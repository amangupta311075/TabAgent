// --- DATA STRUCTURES AND SETUP ---

let chartInstance = null;
let lastAnalysisData = null; // Store the full analysis data for filtering

const CATEGORY_COLORS = {
    'Code & Documentation': '#4f46e5', // Indigo
    'Work/Writing': '#10b981', // Emerald
    'Research/Learning': '#f59e0b', // Amber
    'News & Media': '#ef4444', // Red
    'Entertainment/Social': '#8b5cf6', // Violet
    'Shopping/Casual': '#3b82f6', // Blue
    'Other': '#9ca3af', // Gray
    'Internal/System': '#e5e7eb' // Light Gray
};

// Helper function to show messages
function showMessage(text, type = 'success') {
    const box = document.getElementById('messageBox');
    box.textContent = text;
    box.className = `p-2 mb-4 rounded-lg text-xs font-medium ${type === 'success' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`;
    box.classList.remove('hidden');
    setTimeout(() => { box.classList.add('hidden'); }, 5000);
}

// --- CORE LOGIC (Communicates with background.js) ---

// 1. Requests the analysis from the background service worker
// Returns a Promise that resolves with the analysis response
function fetchAnalysis() {
    const runAnalysisBtn = document.getElementById('runAnalysisBtn');
    if (runAnalysisBtn) {
        runAnalysisBtn.disabled = true;
        runAnalysisBtn.textContent = 'Analyzing...';
    }

    return new Promise((resolve, reject) => {
        // Send message to background.js to perform the analysis and get results
        chrome.runtime.sendMessage({ action: "getAnalysisData" }, (response) => {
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

            if (response && response.staleTabs && response.summaryData) {
                lastAnalysisData = response;
                // Apply slider filter and render
                try { applySliderFilter(); } catch (e) { console.error('applySliderFilter error', e); }
                resolve(response);
            } else {
                showMessage("No tabs tracked yet. Browse for a few minutes and try again!", 'error');
                resolve(response || {});
            }
        });
    });
}

// Debug: request raw storage/tab data from background
function fetchDump() {
    // First attempt: read storage directly from the popup (avoids service worker timing issues)
    const t0 = Date.now();
    console.log(`fetchDump(storage) request at ${t0}`);
    try {
        chrome.storage.local.get('tabUsageData', (result) => {
            const t1 = Date.now();
            if (chrome.runtime.lastError) {
                const errMsg = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
                console.warn('chrome.storage.local.get failed, falling back to messaging:', errMsg);
                // Fallback to messaging
                fallbackMessageDump(t0);
                return;
            }

            const data = result['tabUsageData'] || {};
            console.log(`fetchDump(storage) response at ${t1} (delta ${t1 - t0}ms)`, data);
            const rawCount = Object.keys(data || {}).length;
            showMessage(`Dump successful (storage): ${rawCount} entries logged to console.`, 'success');
            console.log('Dumped tab data (from storage):', data);
        });
    } catch (e) {
        console.warn('chrome.storage.local.get threw, falling back to messaging', e);
        fallbackMessageDump(t0);
    }
}

// Show all tabs that have zero visits (ignore createdAt filter)
async function showZeroVisitTabs() {
    if (!lastAnalysisData) {
        // Automatically fetch latest analysis, then continue
        try {
            await fetchAnalysis();
        } catch (e) {
            console.error('showZeroVisitTabs: fetchAnalysis failed', e);
            return;
        }
    }

    const zeroTabs = (lastAnalysisData && lastAnalysisData.allTabs ? lastAnalysisData.allTabs : []).filter(tab => tab.visitCount === 0);
    console.log(`showZeroVisitTabs: found ${zeroTabs.length} tabs with visitCount===0`);
    // Annotate tabs with human-readable dates for display
    zeroTabs.forEach(t => {
        t._createdAtReadable = t.createdAt ? new Date(t.createdAt).toLocaleString() : (t.lastActive ? new Date(t.lastActive).toLocaleString() : 'unknown');
    });
    renderStaleTabs(zeroTabs);
    showMessage(`Showing ${zeroTabs.length} tabs with 0 visits.`, 'success');
}

// Show tabs not visited within the selected duration
async function showUnvisitedTabs() {
    if (!lastAnalysisData) {
        // Automatically fetch latest analysis, then continue
        try {
            await fetchAnalysis();
        } catch (e) {
            console.error('showUnvisitedTabs: fetchAnalysis failed', e);
            return;
        }
    }

    const notVisitedDays = parseInt(document.getElementById('notVisitedSlider').value);
    const cutoffTime = Date.now() - (notVisitedDays * 24 * 60 * 60 * 1000);

    const unvisitedTabs = (lastAnalysisData && lastAnalysisData.allTabs ? lastAnalysisData.allTabs : []).filter(tab => {
        // Show tabs where lastActive is older than cutoff (not visited recently)
        const lastActiveTime = tab.lastActive || tab.createdAt || 0;
        const isUnvisited = lastActiveTime < cutoffTime;
        return isUnvisited;
    });

    console.log(`showUnvisitedTabs: found ${unvisitedTabs.length} tabs not visited in last ${notVisitedDays} days`);
    
    // Annotate tabs with human-readable dates
    unvisitedTabs.forEach(t => {
        t._lastActiveReadable = t.lastActive ? new Date(t.lastActive).toLocaleString() : 'never';
    });
    
    renderStaleTabs(unvisitedTabs);
    showMessage(`Showing ${unvisitedTabs.length} tabs not visited in last ${notVisitedDays} days.`, 'success');
}

function fallbackMessageDump(t0) {
    console.log(`fallbackMessageDump request at ${t0}`);
    chrome.runtime.sendMessage({ action: 'dumpTabData' }, (response) => {
        const t1 = Date.now();
        console.log(`fallbackMessageDump response at ${t1} (delta ${t1 - t0}ms)`, response);

        if (chrome.runtime.lastError) {
            const errMsg = chrome.runtime.lastError && chrome.runtime.lastError.message ? chrome.runtime.lastError.message : String(chrome.runtime.lastError);
            console.error('dumpData runtime.lastError', chrome.runtime.lastError);
            showMessage('Error requesting dump data via message: ' + errMsg, 'error');
            return;
        }

        if (!response) {
            console.error('dumpData: no response (undefined)');
            showMessage('No response from background script.', 'error');
            return;
        }

        if (response && response.success) {
            try {
                console.log('Dumped tab data (message):', response.data);
                const rawCount = Object.keys(response.data || {}).length;
                showMessage(`Dump successful (message): ${rawCount} entries logged to console.`, 'success');
            } catch (e) {
                console.error('Error processing dump response', e, response);
                showMessage('Dump returned data but processing failed. See console.', 'error');
            }
        } else {
            const err = response && response.error ? (typeof response.error === 'string' ? response.error : JSON.stringify(response.error)) : 'unknown';
            console.error('dumpData failed', response);
            showMessage(`Dump failed: ${err}`, 'error');
        }
    });
}

// Filter tabs based on days idle slider
function applySliderFilter() {
    if (!lastAnalysisData) return;
    
    const daysIdle = parseInt(document.getElementById('daysIdleSlider').value);
    const cutoffTime = Date.now() - (daysIdle * 24 * 60 * 60 * 1000);
    
    console.log(`Filter: daysIdle=${daysIdle}, cutoffTime=${cutoffTime}, now=${Date.now()}`);
    console.log(`Total tabs in storage: ${lastAnalysisData.allTabs.length}`);
    
    // Filter tabs: created within cutoff time AND have 0 visits
    const filteredTabs = lastAnalysisData.allTabs.filter(tab => {
        // Use createdAt when available; fall back to lastActive (older data)
        const createdAt = tab.createdAt || tab.lastActive || 0;
        const isRecent = createdAt >= cutoffTime;
        const hasZeroVisits = tab.visitCount === 0;
        console.log(`Tab: ${tab.title} | createdAt=${tab.createdAt} | lastActive=${tab.lastActive} | chosen=${createdAt} | visitCount=${tab.visitCount} | recent=${isRecent} (cutoff=${cutoffTime}) | zeroVisits=${hasZeroVisits}`);
        return isRecent && hasZeroVisits;
    });
    
    console.log(`Filtered tabs with 0 visits: ${filteredTabs.length}`);
    
    renderStaleTabs(filteredTabs);
    renderChart(lastAnalysisData.summaryData);
    
    const totalActiveTime = lastAnalysisData.summaryData.reduce((sum, d) => sum + (d.minutes * 60000), 0);
    renderSummaryText(lastAnalysisData.summaryData, totalActiveTime);
    
    showMessage(`Found ${filteredTabs.length} tabs opened in last ${daysIdle} days with 0 visits.`, 'success');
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

// --- RENDERING FUNCTIONS ---

// Renders the list of recommended tabs to close
function renderStaleTabs(staleTabs) {
    const listContainer = document.getElementById('staleTabsList');
    const countSpan = document.getElementById('staleCount');
    listContainer.innerHTML = ''; // Clear previous results

    if (staleTabs.length === 0) {
        listContainer.innerHTML = '<p class="text-gray-400 italic text-sm">No tabs identified as overly stale. Good job!</p>';
    } else {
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
            const timeAgo = referenceTs ? Math.floor((Date.now() - referenceTs) / 60000) : 'N/A';
            const readable = tab._createdAtReadable || (referenceTs ? new Date(referenceTs).toLocaleString() : 'unknown');

            const tabElement = document.createElement('div');
            tabElement.className = 'tab-list-item stale-tab flex justify-between items-center p-2 rounded-lg bg-white shadow-sm';
            tabElement.innerHTML = `
                <div class="flex-1 min-w-0">
                    <p class="font-medium text-gray-800 truncate text-sm">${tab.title}</p>
                    <p class="text-xs text-gray-500 truncate">${hostname}</p>
                    <p class="text-xs text-gray-600 mt-0.5">Opened: ${readable}</p>
                    <p class="text-xs text-red-500 mt-0.5">Idle ${timeAgo}m | Visits ${tab.visitCount}</p>
                </div>
                <button class="close-tab-btn ml-4 bg-red-500 text-white text-xs font-semibold py-1 px-2 rounded-full hover:bg-red-600 transition duration-150" data-tab-id="${tab.id}">
                    Close
                </button>
            `;
            listContainer.appendChild(tabElement);
        });
        
        // Attach click listeners to all close buttons
        document.querySelectorAll('.close-tab-btn').forEach(button => {
            button.addEventListener('click', (e) => {
                e.preventDefault();
                const tabId = button.getAttribute('data-tab-id');
                closeTab(tabId);
            });
        });
    }
    countSpan.textContent = staleTabs.length;
}

// Renders the Chart.js Donut Chart
function renderChart(summaryData) {
    const ctx = document.getElementById('timeSpentChart').getContext('2d');
    
    if (chartInstance) {
        chartInstance.destroy();
    }

    const labels = summaryData.map(d => `${d.category} (${d.percentage}%)`);
    const data = summaryData.map(d => d.minutes);
    const colors = summaryData.map(d => CATEGORY_COLORS[d.category] || CATEGORY_COLORS['Other']);

    chartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: data,
                backgroundColor: colors,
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
                            size: 10
                        },
                        boxWidth: 10,
                        padding: 8
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const value = context.parsed;
                            return `${context.label}: ${value} min`;
                        }
                    }
                }
            }
        }
    });
}

// Renders the summary text block
function renderSummaryText(summaryData, totalActiveTime) {
    const summaryEl = document.getElementById('summaryText');
    if (totalActiveTime === 0) {
        summaryEl.innerHTML = '<p class="italic">No tracked activity yet.</p>';
        return;
    }
    
    // Find the top category
    const topCategory = summaryData.reduce((prev, current) => (prev.minutes > current.minutes) ? prev : current);
    
    const totalMinutes = Math.round(totalActiveTime / 60000);

    let summaryHtml = `<p class="font-semibold text-gray-800">Total session time: ${totalMinutes} minutes.</p>`;
    summaryHtml += `<p class="mt-1 text-sm">Most time spent in 
        <span class="font-bold" style="color: ${CATEGORY_COLORS[topCategory.category]}">${topCategory.category}</span> (${topCategory.percentage}%)</p>`;
    
    summaryEl.innerHTML = summaryHtml;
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
    } else {
        console.error('runAnalysisBtn not found in DOM');
    }
    
    // Slider event listener
    if (slider) {
        slider.addEventListener('input', (e) => {
            const days = e.target.value;
            document.getElementById('sliderValue').textContent = `${days} day${days > 1 ? 's' : ''}`;
            document.getElementById('sliderDays').textContent = days;
            applySliderFilter();
        });
    }

    if (dumpBtn) {
        dumpBtn.addEventListener('click', (e) => {
            e.preventDefault();
            fetchDump();
        });
    }
    const showZeroBtn = document.getElementById('showZeroBtn');
    if (showZeroBtn) {
        showZeroBtn.addEventListener('click', (e) => {
            e.preventDefault();
            showZeroVisitTabs();
        });
    }
    const showUnvisitedBtn = document.getElementById('showUnvisitedBtn');
    if (showUnvisitedBtn) {
        showUnvisitedBtn.addEventListener('click', (e) => {
            e.preventDefault();
            showUnvisitedTabs();
        });
    }
    
    const notVisitedSlider = document.getElementById('notVisitedSlider');
    if (notVisitedSlider) {
        notVisitedSlider.addEventListener('input', (e) => {
            const days = e.target.value;
            document.getElementById('notVisitedValue').textContent = `${days} day${days > 1 ? 's' : ''}`;
            document.getElementById('notVisitedDays').textContent = days;
        });
    }
});