// --- DATA STRUCTURES AND SETUP ---

let chartInstance = null;

let lastAnalysisData = null; // Store the full analysis data for filtering
let currentStaleTabs = []; // Store currently displayed stale tabs
let aiInsights = {}; // Store AI insights by URL
const GEMINI_API_KEY = 'AIzaSyDUrju5G1CC4H0ftbUghtggNUVdOZr30Ig';
const CACHE_VERSION = 'v3_granular_fix'; // Increment to force cache clear

const CATEGORY_COLORS = {
    'Developer': '#4f46e5', // Indigo
    'Work': '#10b981', // Emerald
    'News': '#ef4444', // Red
    'Entertainment': '#8b5cf6', // Violet
    'Social': '#ec4899', // Pink
    'Shopping': '#3b82f6', // Blue
    'Other': '#9ca3af', // Gray
    'Internal/System': '#e5e7eb' // Light Gray
};

// Helper function to show messages
function showMessage(text, type = 'success') {
    const box = document.getElementById('messageBox');
    box.textContent = text;
    box.className = `p-2 mb-4 rounded-lg text-xs font-medium ${type === 'success' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`;
    box.classList.remove('hidden');
    // setTimeout(() => { box.classList.add('hidden'); }, 5000); // User requested persistent messages
}

// --- CORE LOGIC (Communicates with background.js) ---

// 1. Requests the analysis from the background service worker
// Returns a Promise that resolves with the analysis response
// 1. Requests the analysis from the background service worker
// Returns a Promise that resolves with the analysis response
// Helper: Generate a granular key for URL categorization
function getGranularKey(urlStr) {
    try {
        const url = new URL(urlStr);
        const host = url.hostname;

        // Google Workspace special handling
        if (host === 'docs.google.com') {
            const pathParts = url.pathname.split('/');
            if (pathParts.length > 1 && pathParts[1]) {
                // e.g. docs.google.com/spreadsheets, docs.google.com/document
                return `${host}/${pathParts[1]}`;
            }
        }

        // Moma (intranet) or other short hostnames
        if (!host.includes('.')) {
            return host;
        }

        return host;
    } catch (e) {
        return urlStr; // Fallback
    }
}

// 1. Requests the analysis from the background service worker
// Returns a Promise that resolves with the analysis response
async function fetchAnalysis() {
    const runAnalysisBtn = document.getElementById('runAnalysisBtn');
    if (runAnalysisBtn) {
        runAnalysisBtn.disabled = true;
        runAnalysisBtn.textContent = 'Analyzing...';
    }

    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ action: "getAnalysisData" }, async (response) => {
            if (runAnalysisBtn) {
                runAnalysisBtn.disabled = false;
                runAnalysisBtn.textContent = 'Get Latest Results';
            }

            if (chrome.runtime.lastError) {
                const errMsg = chrome.runtime.lastError && chrome.runtime.lastError.message ? chrome.runtime.lastError.message : String(chrome.runtime.lastError);
                showMessage("Error fetching data: " + errMsg, 'error');
                reject(new Error(errMsg));
                return;
            }

            if (response && response.staleTabs) {
                lastAnalysisData = response;

                // --- Granular AI Categorization Logic ---
                if (response.allTabs) {
                    try {
                        // 1. Aggregate usage by Granular Key
                        const granularUsage = {};
                        response.allTabs.forEach(tab => {
                            if (tab.totalTimeActive > 0) {
                                const key = getGranularKey(tab.url);
                                granularUsage[key] = (granularUsage[key] || 0) + tab.totalTimeActive;
                            }
                        });

                        // 2. Load cache and check version
                        const storage = await chrome.storage.local.get(['domainCategoryCache', 'cacheVersion']);
                        let cache = storage.domainCategoryCache || {};

                        // Force clear cache if version mismatch
                        if (storage.cacheVersion !== CACHE_VERSION) {
                            console.log('Cache version mismatch. Clearing cache for granular re-analysis.');
                            cache = {};
                            await chrome.storage.local.set({
                                domainCategoryCache: {},
                                cacheVersion: CACHE_VERSION
                            });
                        }

                        // 3. Identify new keys
                        const keys = Object.keys(granularUsage);
                        const newKeys = keys.filter(k => !cache[k]);

                        if (newKeys.length > 0) {
                            console.log(`Categorizing ${newKeys.length} new granular keys with AI...`);
                            const newCategories = await categorizeDomainsWithAI(newKeys);

                            // Update cache
                            cache = { ...cache, ...newCategories };
                            await chrome.storage.local.set({ domainCategoryCache: cache });
                        }

                        // 4. Re-calculate summaryData based on AI categories
                        // Removed old summary calculation
                        // const aiSummaryData = calculateSummaryFromAI(granularUsage, cache);
                        // lastAnalysisData.summaryData = aiSummaryData; // Override background summary

                    } catch (e) {
                        console.error("AI Categorization failed, using fallback:", e);
                    }
                }
                // -------------------------------

                applySliderFilter(false);
                renderEstimatedMemory(response.allTabs);
                resolve(response);
            } else {
                showMessage("No tabs tracked yet. Browse for a few minutes and try again!", 'error');
                resolve(response || {});
            }
        });
    });
}

// Helper: Categorize domains using Gemini
async function categorizeDomainsWithAI(keys) {
    if (!keys.length) return {};

    // Batch keys to avoid huge prompts (max 50 at a time)
    const batches = [];
    for (let i = 0; i < keys.length; i += 50) {
        batches.push(keys.slice(i, i + 50));
    }

    let allCategories = {};

    for (const batch of batches) {
        const prompt = `You are a precise classifier. Categorize these URL signatures into specific Application Names (e.g., "Google Docs", "GitHub", "Slack", "YouTube", "Amazon").
Rules:
1. Be specific. "Google Sheets" is better than "Google". "VS Code" is better than "Development".
2. NEVER use "Other", "General", "Unknown", "Browser Utilities", or "Utilities".
3. If a signature is a domain, identify the primary service (e.g., "amazon.com" -> "Amazon").
4. If it's an internal tool or unclear, make a best guess based on the name (e.g., "moma" -> "Internal Tool").

Signatures: ${batch.join(', ')}

Return ONLY valid JSON mapping signature to category.
JSON:`;

        try {
            const apiKey = GEMINI_API_KEY;
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
            });

            const data = await response.json();
            let text = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

            // Clean JSON
            text = text.replace(/```json/g, '').replace(/```/g, '').trim();
            const batchResult = JSON.parse(text);
            allCategories = { ...allCategories, ...batchResult };

        } catch (e) {
            console.error("Batch categorization failed:", e);
            // Fallback for failed batch
            batch.forEach(k => allCategories[k] = 'General');
        }
    }

    return allCategories;
}

// Dynamic color generation
function getColorForCategory(category) {
    // Known categories
    if (CATEGORY_COLORS[category]) return CATEGORY_COLORS[category];

    // Generate consistent color from string
    let hash = 0;
    for (let i = 0; i < category.length; i++) {
        hash = category.charCodeAt(i) + ((hash << 5) - hash);
    }

    const c = (hash & 0x00FFFFFF).toString(16).toUpperCase();
    return '#' + '00000'.substring(0, 6 - c.length) + c;
}

// Helper: Calculate summary data from domain usage and cache
// function calculateSummaryFromAI(domainUsage, cache) {
//     // ... removed ...
// }


// Filter tabs based on days idle slider
function applySliderFilter(silent = false) {
    if (!lastAnalysisData) return;

    const daysIdle = parseInt(document.getElementById('daysIdleSlider').value);
    const cutoffTime = Date.now() - (daysIdle * 24 * 60 * 60 * 1000);

    // Filter tabs: created within cutoff time AND have 0 visits
    const filteredTabs = lastAnalysisData.allTabs.filter(tab => {
        const createdAt = tab.createdAt || tab.lastActive || 0;
        const isRecent = createdAt >= cutoffTime;
        const hasZeroVisits = tab.visitCount === 0;
        return isRecent && hasZeroVisits;
    });

    // Sort by oldest first
    filteredTabs.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    currentStaleTabs = filteredTabs;

    if (!silent) {
        renderStaleTabs(filteredTabs, true);
        showMessage(`Found ${filteredTabs.length} tabs opened in last ${daysIdle} days with 0 visits.`, 'success');
    }

    // Removed old chart rendering
    // renderChart(lastAnalysisData.summaryData);

    // const totalActiveTime = lastAnalysisData.summaryData.reduce((sum, d) => sum + (d.minutes * 60000), 0);
    // renderSummaryText(lastAnalysisData.summaryData, totalActiveTime);
}

// 2. Closes a tab via the background script
function closeTab(id) {
    if (typeof id === 'string') {
        id = parseInt(id);
    }
    if (isNaN(id)) {
        showMessage('Invalid tab ID', 'error');
        return;
    }
    chrome.runtime.sendMessage({ action: "closeTab", tabId: id }, (response) => {
        if (chrome.runtime.lastError) {
            showMessage('Error closing tab: ' + chrome.runtime.lastError.message, 'error');
            return;
        }
        if (response && response.success) {
            showMessage(`Tab closed successfully!`, 'success');
            // Refresh data after successful closure
            fetchAnalysis();
        } else {
            showMessage(`Failed to close tab: ${response?.error || 'Unknown error.'}`, 'error');
        }
    });
}

// 3. Batch closes multiple tabs
function closeBatch(ids) {
    if (!ids || ids.length === 0) return;

    chrome.runtime.sendMessage({ action: "closeTabs", tabIds: ids }, (response) => {
        if (chrome.runtime.lastError) {
            showMessage('Error closing tabs: ' + chrome.runtime.lastError.message, 'error');
            return;
        }
        if (response && response.success) {
            showMessage(`Closed ${ids.length} tabs successfully!`, 'success');
            fetchAnalysis();
        } else {
            showMessage(`Failed to close tabs: ${response?.error || 'Unknown error.'}`, 'error');
        }
    });
}

// Helper to find duplicates for a given URL
function getDuplicates(url) {
    if (!lastAnalysisData || !lastAnalysisData.allTabs) return [];
    return lastAnalysisData.allTabs.filter(t => t.url === url);
}


// --- AI ANALYSIS ENGINE (Chrome Built-in + Gemini API Fallback) ---
// --- AI ANALYSIS ENGINE (Chrome Built-in + Gemini API Fallback) ---
async function analyzeWithAI() {
    const btn = document.getElementById('analyzeAiBtn');
    if (!currentStaleTabs || currentStaleTabs.length === 0) {
        showMessage('No tabs to analyze.', 'error');
        return;
    }

    try {
        btn.disabled = true;
        btn.innerHTML = 'Thinking...';

        const tabList = currentStaleTabs.map(t => `- ${t.title} (${t.url})`).join('\n');

        const prompt = `You are a JSON-only API. Analyze these browser tabs.
Tabs:
${tabList}

Return a JSON object where keys are URLs and values are objects with:
- "category": A short, descriptive category (e.g., "Social Media", "Development", "News", "Shopping", "Design"). Avoid "Other".
- "insight": "Keep - [Reason]" or "Close - [Reason]".

Example:
{
  "https://github.com/foo/bar": { "category": "Development", "insight": "Keep - Code repository" },
  "https://twitter.com/home": { "category": "Social Media", "insight": "Close - Distraction" }
}
JSON:`;

        let result;

        // Try 1: Chrome Built-in AI
        if (window.ai) {
            try {
                const session = await window.ai.createTextSession();
                result = await session.prompt(prompt);
                console.log("Used: Chrome Built-in AI");
            } catch (e) {
                console.warn("Chrome AI failed:", e);
            }
        }

        // Try 2: Gemini API
        if (!result) {
            const apiKey = GEMINI_API_KEY;
            if (apiKey) {
                const modelsResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + apiKey);
                const modelsData = await modelsResponse.json();
                const stableModel = modelsData.models?.find(m =>
                    m.supportedGenerationMethods?.includes('generateContent') &&
                    !m.name.includes('-exp') &&
                    (m.name.includes('flash') || m.name.includes('1.5'))
                );
                const availableModel = stableModel || modelsData.models?.find(m =>
                    m.supportedGenerationMethods?.includes('generateContent')
                );

                const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/${availableModel.name}:generateContent?key=${apiKey}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }]
                    })
                });

                const data = await response.json();
                result = data.candidates[0].content.parts[0].text;
                console.log("Used: Gemini API with model", availableModel.name);
            } else {
                throw new Error('No AI available. Please enable Chrome AI flags OR add your Gemini API key in settings.');
            }
        }

        console.log("AI Result:", result);

        // Parse result
        let jsonStr = result.trim();
        if (jsonStr.startsWith('```json')) {
            jsonStr = jsonStr.replace(/^```json/, '').replace(/```$/, '').trim();
        }
        if (jsonStr.startsWith('```')) {
            jsonStr = jsonStr.replace(/^```/, '').replace(/```$/, '').trim();
        }

        const analysisMap = JSON.parse(jsonStr);

        // Update UI with AI insights
        let keepCount = 0;
        let closeCount = 0;

        // Restore cache variables
        const storage = await chrome.storage.local.get('domainCategoryCache');
        let cache = storage.domainCategoryCache || {};
        let cacheUpdated = false;

        currentStaleTabs.forEach(tab => {
            const data = analysisMap[tab.url];
            if (data) {
                // 1. Update Insight
                aiInsights[tab.url] = data.insight;

                // Count Keep/Close
                if (data.insight && data.insight.toLowerCase().startsWith('keep')) {
                    keepCount++;
                } else {
                    closeCount++;
                }

                // 2. Update Category Cache (Still useful for list view)
                try {
                    const key = getGranularKey(tab.url);
                    if (data.category && data.category !== 'Other') {
                        cache[key] = data.category;
                        cacheUpdated = true;
                    }
                } catch (e) {
                    // Ignore invalid URLs
                }
            }
        });

        // Save updated cache
        if (cacheUpdated) {
            await chrome.storage.local.set({ domainCategoryCache: cache });
        }

        // Render Keep/Kill Chart
        renderKeepKillChart(keepCount, closeCount);

        // Re-render the list with AI insights
        renderStaleTabs(currentStaleTabs);
        showMessage('AI Analysis Complete! Recommendation chart updated.', 'success');

        // Show "Close Recommended" button if there are tabs to close
        const closeRecBtn = document.getElementById('closeRecommendedBtn');
        if (closeRecBtn) {
            if (closeCount > 0) {
                closeRecBtn.classList.remove('hidden');
                closeRecBtn.classList.add('flex'); // Add flex layout
                closeRecBtn.innerHTML = `
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="h-3 w-3">
                        <path fill-rule="evenodd" d="M16.5 4.478v.227a48.816 48.816 0 013.878.512.75.75 0 11-.256 1.478l-.209-.035-1.005 13.07a3 3 0 01-2.991 2.77H8.084a3 3 0 01-2.991-2.77L4.087 6.66l-.209.035a.75.75 0 01-.256-1.478A48.567 48.567 0 017.5 4.705v-.227c0-1.564 1.213-2.9 2.816-2.951a52.662 52.662 0 013.369 0c1.603.051 2.815 1.387 2.815 2.951zm-6.136-1.452a51.196 51.196 0 013.273 0C14.39 3.05 15 3.684 15 4.478v.113a49.488 49.488 0 00-6 0v-.113c0-.794.609-1.428 1.364-1.452zm-.355 5.945a.75.75 0 10-1.5.058l.347 9a.75.75 0 101.499-.058l-.346-9zm5.48.058a.75.75 0 10-1.498-.058l-.347 9a.75.75 0 001.5.058l.345-9z" clip-rule="evenodd" />
                    </svg>
                    Close ${closeCount} Rec.
                `;
            } else {
                closeRecBtn.classList.add('hidden');
                closeRecBtn.classList.remove('flex');
            }
        }

        // Re-render the list with AI insights
        renderStaleTabs(currentStaleTabs);
        showMessage('AI Analysis Complete! Chart and insights updated.', 'success');

    } catch (e) {
        console.error('AI Error:', e);
        showMessage(`AI Error: ${e.message}`, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="h-3 w-3">
                <path fill-rule="evenodd" d="M9 4.5a.75.75 0 01.721.544l.813 2.846a3.75 3.75 0 002.576 2.576l2.846.813a.75.75 0 010 1.442l-2.846.813a3.75 3.75 0 00-2.576 2.576l-.813 2.846a.75.75 0 01-1.442 0l-.813-2.846a3.75 3.75 0 00-2.576-2.576l-2.846-.813a.75.75 0 010-1.442l2.846-.813a3.75 3.75 0 002.576-2.576l.813-2.846A.75.75 0 019 4.5zM18 1.5a.75.75 0 01.728.568l.258 1.036c.236.94.97 1.674 1.91 1.91l1.036.258a.75.75 0 010 1.456l-1.036.258c-.94.236-1.674.97-1.91 1.91l-.258 1.036a.75.75 0 01-1.456 0l-.258-1.036a2.625 2.625 0 00-1.91-1.91l-1.036-.258a.75.75 0 010-1.456l1.036-.258a2.625 2.625 0 001.91-1.91l.258-1.036A.75.75 0 0118 1.5z" clip-rule="evenodd" />
            </svg>
            AI Analyze
        `;
    }
}

// --- AI ACTIVITY ANALYSIS ---
async function analyzeActivityWithAI() {
    const btn = document.getElementById('analyzeActivityBtn');
    if (!lastAnalysisData || !lastAnalysisData.summaryData) {
        showMessage('Please run analysis first.', 'error');
        return;
    }

    try {
        btn.disabled = true;
        btn.innerHTML = 'Analyzing...';

        const activitySummary = lastAnalysisData.summaryData.map(d =>
            `${d.category}: ${d.minutes} minutes (${d.percentage}%)`
        ).join('\n');

        const prompt = `You are a productivity coach. Analyze this browsing activity and provide 3-4 actionable insights.

Activity:
${activitySummary}

Provide insights in this JSON format:
{
  "insights": [
    "Insight 1: ...",
    "Insight 2: ..."
  ]
}

JSON:`;

        let result;

        // Try Chrome Built-in AI first
        if (window.ai) {
            try {
                const session = await window.ai.createTextSession();
                result = await session.prompt(prompt);
                console.log("Used: Chrome Built-in AI for activity");
            } catch (e) {
                console.warn("Chrome AI failed:", e);
            }
        }

        // Try Gemini API
        if (!result) {
            const apiKey = GEMINI_API_KEY;
            if (apiKey) {
                const modelsResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + apiKey);
                const modelsData = await modelsResponse.json();
                const stableModel = modelsData.models?.find(m =>
                    m.supportedGenerationMethods?.includes('generateContent') &&
                    !m.name.includes('-exp') &&
                    (m.name.includes('flash') || m.name.includes('1.5'))
                );
                const availableModel = stableModel || modelsData.models?.find(m =>
                    m.supportedGenerationMethods?.includes('generateContent')
                );

                const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/${availableModel.name}:generateContent?key=${apiKey}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }]
                    })
                });

                const data = await response.json();
                result = data.candidates[0].content.parts[0].text;
                console.log("Used: Gemini API for activity");
            } else {
                throw new Error('No AI available. Please add your Gemini API key in settings.');
            }
        }

        // Parse result
        let jsonStr = result.trim();
        if (jsonStr.startsWith('```json')) {
            jsonStr = jsonStr.replace(/^```json/, '').replace(/```$/, '').trim();
        }
        if (jsonStr.startsWith('```')) {
            jsonStr = jsonStr.replace(/^```/, '').replace(/```$/, '').trim();
        }

        const analysisData = JSON.parse(jsonStr);

        // Display insights
        const summaryText = document.getElementById('summaryText');
        const insightsHtml = analysisData.insights.map((insight, i) =>
            `<p class="text-xs text-left mb-2"><span class="font-bold text-green-600">💡 ${i + 1}.</span> ${insight}</p>`
        ).join('');

        summaryText.innerHTML = `<div class="bg-green-50 p-3 rounded border border-green-200">${insightsHtml}</div>`;
        showMessage('AI Activity Insights generated!', 'success');

    } catch (e) {
        console.error('AI Activity Error:', e);
        showMessage(`AI Error: ${e.message}`, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M5 2a1 1 0 011 1v1h1a1 1 0 010 2H6v1a1 1 0 01-2 0V6H3a1 1 0 010-2h1V3a1 1 0 011-1zm0 10a1 1 0 011 1v1h1a1 1 0 110 2H6v1a1 1 0 11-2 0v-1H3a1 1 0 110-2h1v-1a1 1 0 011-1zM12 2a1 1 0 01.967.744L14.146 7.2 17.5 9.134a1 1 0 010 1.732l-3.354 1.935-1.18 4.455a1 1 0 01-1.933 0L9.854 12.8 6.5 10.866a1 1 0 010-1.732l3.354-1.935 1.18-4.455A1 1 0 0112 2z" clip-rule="evenodd" />
            </svg>
            AI Insights
        `;
    }
}

// --- RENDERING FUNCTIONS ---

// Renders the list of recommended tabs to close
function renderStaleTabs(staleTabs, updateCount = false) {
    const listContainer = document.getElementById('staleTabsList');
    const countSpan = document.getElementById('staleCount');
    listContainer.innerHTML = ''; // Clear previous results

    if (staleTabs.length === 0) {
        listContainer.innerHTML = '<p class="text-gray-400 italic text-sm">No tabs identified as overly stale. Good job!</p>';
        document.getElementById('closeAllStaleBtn').classList.add('hidden');
    } else {
        document.getElementById('closeAllStaleBtn').classList.remove('hidden');

        staleTabs.forEach(tab => {
            // Compute a readable hostname safely
            let hostname = '';
            try {
                hostname = new URL(tab.url || 'about:blank').hostname || (tab.url || 'about:blank');
            } catch (e) {
                hostname = tab.url || 'about:blank';
            }

            // Prefer createdAt for recency display, otherwise lastActive
            const referenceTs = tab.createdAt || tab.lastActive || 0;

            // Calculate days and hours
            let timeAgoDisplay = 'N/A';
            if (referenceTs) {
                const totalHours = Math.floor((Date.now() - referenceTs) / (60 * 60 * 1000));
                const days = Math.floor(totalHours / 24);
                const hours = totalHours % 24;

                if (days > 0) {
                    timeAgoDisplay = hours > 0 ? `${days}d ${hours}h` : `${days}d`;
                } else {
                    timeAgoDisplay = `${hours}h`;
                }
            }

            const readable = tab._createdAtReadable || (referenceTs ? new Date(referenceTs).toLocaleString() : 'unknown');

            // Format last visited date
            const lastVisited = tab.lastActive ? new Date(tab.lastActive).toLocaleString() : 'Never';

            // Check for duplicates
            const duplicates = getDuplicates(tab.url);
            const duplicateCount = duplicates.length;
            const hasDuplicates = duplicateCount > 1;

            const tabElement = document.createElement('div');
            tabElement.className = 'tab-list-item stale-tab flex flex-col p-1.5 rounded border border-gray-100 bg-white hover:bg-gray-50 transition-colors';

            let controlsHtml = '';
            if (hasDuplicates) {
                controlsHtml = `
                    <div class="flex gap-2 mt-2 justify-end border-t pt-2 border-gray-100 w-full">
                        <span class="text-xs text-orange-600 font-medium self-center mr-auto">${duplicateCount - 1} other copies</span>
                        <button class="close-dupes-btn bg-orange-100 text-orange-700 text-xs font-semibold py-1 px-2 rounded hover:bg-orange-200 transition" data-url="${tab.url}">
                            Close Duplicates
                        </button>
                        <button class="close-all-btn bg-red-100 text-red-700 text-xs font-semibold py-1 px-2 rounded hover:bg-red-200 transition" data-url="${tab.url}">
                            Close All (${duplicateCount})
                        </button>
                    </div>
                `;
            } else {
                controlsHtml = `
                    <div class="flex justify-end mt-1">
                        <button class="close-tab-btn bg-red-500 text-white text-xs font-semibold py-1 px-2 rounded-full hover:bg-red-600 transition duration-150" data-tab-id="${tab.id}">
                            Close
                        </button>
                    </div>
                `;
            }

            // AI Insight (if available)
            const aiInsight = aiInsights[tab.url];
            let aiInsightHtml = '';
            if (aiInsight) {
                const isKeep = aiInsight.toLowerCase().includes('keep');
                const bgColor = isKeep ? 'bg-blue-50' : 'bg-purple-50';
                const textColor = isKeep ? 'text-blue-700' : 'text-purple-700';
                aiInsightHtml = `
                    <div class="mt-1 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium ${bgColor} ${textColor}">
                        <span class="mr-1">🤖</span> AI: ${aiInsight}
                    </div>
                `;
            }

            tabElement.innerHTML = `
                <div class="flex items-start gap-3 w-full">
                    <div class="flex-1 min-w-0">
                        <div class="flex items-start justify-between gap-2 mb-1">
                            <p class="font-semibold text-gray-900 truncate text-sm leading-tight" title="${tab.title}">${tab.title}</p>
                        </div>
                        <div class="flex items-center gap-2 text-xs text-gray-500 mb-1">
                            <svg class="h-3 w-3 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                            </svg>
                            <span class="truncate max-w-[180px] font-mono" title="${tab.url}">${hostname}</span>
                        </div>
                        <div class="flex items-center gap-3 text-xs">
                            <span class="inline-flex items-center gap-1 text-indigo-600 font-medium">
                                <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                                ${lastVisited}
                            </span>
                            <span class="inline-flex items-center gap-1 text-amber-600 font-medium">
                                <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                                ${timeAgoDisplay} idle
                            </span>
                            <span class="inline-flex items-center gap-1 text-gray-500">
                                <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                </svg>
                                ${tab.visitCount} visits
                            </span>
                        </div>
                        ${aiInsightHtml ? `<div class="mt-2">${aiInsightHtml}</div>` : ''}
                    </div>
                </div>
                ${controlsHtml}
            `;
            listContainer.appendChild(tabElement);
        });

        // Attach listeners for standard close
        document.querySelectorAll('.close-tab-btn').forEach(button => {
            button.addEventListener('click', (e) => {
                e.preventDefault();
                closeTab(button.getAttribute('data-tab-id'));
            });
        });

        // Attach listeners for duplicate actions
        document.querySelectorAll('.close-dupes-btn').forEach(button => {
            button.addEventListener('click', (e) => {
                e.preventDefault();
                const url = button.getAttribute('data-url');
                const dupes = getDuplicates(url);
                // Sort by lastActive (descending) to keep the most recent one
                dupes.sort((a, b) => b.lastActive - a.lastActive);
                // Remove the first one (most recent) from the delete list
                const toClose = dupes.slice(1).map(t => t.id);
                closeBatch(toClose);
            });
        });

        document.querySelectorAll('.close-all-btn').forEach(button => {
            button.addEventListener('click', (e) => {
                e.preventDefault();
                const url = button.getAttribute('data-url');
                const dupes = getDuplicates(url);
                const toClose = dupes.map(t => t.id);
                closeBatch(toClose);
            });
        });
    }
    if (updateCount) {
        countSpan.textContent = staleTabs.length;
    }
}

// Renders the Keep/Kill Pie Chart
function renderKeepKillChart(keepCount, closeCount) {
    const container = document.getElementById('keepKillChartContainer');
    const summaryEl = document.getElementById('keepKillSummary');
    const ctx = document.getElementById('keepKillChart').getContext('2d');

    // Show container
    container.classList.remove('hidden');

    if (chartInstance) {
        chartInstance.destroy();
    }

    const total = keepCount + closeCount;
    const keepPercent = total > 0 ? Math.round((keepCount / total) * 100) : 0;
    const closePercent = total > 0 ? Math.round((closeCount / total) * 100) : 0;

    chartInstance = new Chart(ctx, {
        type: 'pie',
        data: {
            labels: [`Keep (${keepPercent}%)`, `Close (${closePercent}%)`],
            datasets: [{
                data: [keepCount, closeCount],
                backgroundColor: ['#10b981', '#ef4444'], // Green, Red
                borderColor: '#ffffff',
                borderWidth: 2,
                hoverOffset: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        font: {
                            family: 'Inter',
                            size: 12
                        },
                        padding: 16
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function (context) {
                            const value = context.parsed;
                            return `${context.label.split(' ')[0]}: ${value} tabs`;
                        }
                    }
                }
            }
        }
    });

    summaryEl.innerHTML = `
        <p class="font-medium text-gray-800">Analysis Result</p>
        <p class="text-sm text-gray-500">
            AI suggests keeping <span class="font-bold text-green-600">${keepCount}</span> tabs 
            and closing <span class="font-bold text-red-600">${closeCount}</span> tabs.
        </p>
    `;
}

// Calculates and renders ESTIMATED memory usage based on tab count
function renderEstimatedMemory(allTabs) {
    if (!allTabs) return;

    let totalEstimatedBytes = 0;
    let activeCount = 0;
    let discardedCount = 0;

    allTabs.forEach(tab => {
        if (tab.discarded) {
            totalEstimatedBytes += 10 * 1024 * 1024; // ~10MB for discarded tabs
            discardedCount++;
        } else {
            totalEstimatedBytes += 80 * 1024 * 1024; // ~80MB for active tabs
            activeCount++;
        }
    });


    // Convert to GB
    const estimatedGB = (totalEstimatedBytes / (1024 * 1024 * 1024)).toFixed(2);

    document.getElementById('memUsed').textContent = `~${estimatedGB} GB`;
    document.getElementById('memTotal').textContent = "Estimated"; // Label change
    document.getElementById('memAvailable').textContent = `${activeCount} Active / ${discardedCount} Sleeping`;

    // Visual bar (arbitrary scale, say 16GB max for visualization)
    const arbitraryMax = 16 * 1024 * 1024 * 1024;
    const usagePercent = Math.min(100, Math.round((totalEstimatedBytes / arbitraryMax) * 100));

    const bar = document.getElementById('memBar');
    bar.style.width = `${usagePercent}%`;

    if (usagePercent > 50) {
        bar.className = 'bg-yellow-500 h-2.5 rounded-full';
    } else {
        bar.className = 'bg-indigo-600 h-2.5 rounded-full';
    }
}

// Initializer and Event Listeners setup
document.addEventListener('DOMContentLoaded', () => {
    const runBtn = document.getElementById('runAnalysisBtn');
    const slider = document.getElementById('daysIdleSlider');
    const dumpBtn = document.getElementById('dumpDataBtn');

    if (runBtn) {
        runBtn.addEventListener('click', fetchAnalysis);
        // Fetch initial data when the popup opens
        fetchAnalysis();
        // Memory stats will be updated inside fetchAnalysis -> renderMemoryStats
        // fetchMemoryStats(); // Removed system memory fetch
    } else {
        console.error('runAnalysisBtn not found in DOM');
    }

    // Slider event listener
    if (slider) {
        slider.addEventListener('input', (e) => {
            const days = e.target.value;
            document.getElementById('sliderValue').textContent = `${days} day${days > 1 ? 's' : ''}`;
            document.getElementById('sliderDays').textContent = days;
            applySliderFilter(true); // Silent update when sliding
        });
    }

    // AI Analyze Button
    const aiBtn = document.getElementById('analyzeAiBtn');
    if (aiBtn) {
        aiBtn.addEventListener('click', analyzeWithAI);
    }



    // Expand button (open in full page)
    const expandBtn = document.getElementById('expandBtn');
    if (expandBtn) {
        expandBtn.addEventListener('click', () => {
            chrome.tabs.create({ url: chrome.runtime.getURL('fullpage.html') });
        });
    }

    // Close button (for fullpage.html)
    const closeBtn = document.getElementById('closeBtn');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            window.close();
        });
    }

    // AI Activity Insights Button
    const analyzeActivityBtn = document.getElementById('analyzeActivityBtn');
    if (analyzeActivityBtn) {
        analyzeActivityBtn.addEventListener('click', analyzeActivityWithAI);
    }

    // Close All Stale Button
    const closeAllBtn = document.getElementById('closeAllStaleBtn');
    if (closeAllBtn) {
        closeAllBtn.addEventListener('click', () => {
            if (currentStaleTabs && currentStaleTabs.length > 0) {
                const ids = currentStaleTabs.map(t => t.id);
                if (confirm(`Are you sure you want to close all ${ids.length} tabs?`)) {
                    closeBatch(ids);
                }
            }
        });
    }

    // Close Recommended Button
    const closeRecBtn = document.getElementById('closeRecommendedBtn');
    if (closeRecBtn) {
        closeRecBtn.addEventListener('click', () => {
            if (!currentStaleTabs || currentStaleTabs.length === 0) return;

            // Filter tabs that have "Close" insight
            const tabsToClose = currentStaleTabs.filter(tab => {
                const insight = aiInsights[tab.url];
                return insight && insight.toLowerCase().startsWith('close');
            });

            if (tabsToClose.length > 0) {
                const ids = tabsToClose.map(t => t.id);
                if (confirm(`Are you sure you want to close ${ids.length} tabs recommended by AI?`)) {
                    closeBatch(ids);
                    // Hide button after action
                    closeRecBtn.classList.add('hidden');
                }
            } else {
                showMessage('No tabs recommended for closing.', 'success');
            }
        });
    }





});