// Storage key for persistent tab data
const TAB_DATA_KEY = 'tabUsageData';
// Time interval for the periodic check (in minutes)
const CHECK_INTERVAL_MINUTES = 30;

// Default category mappings (same as in simulation)
const URL_CATEGORIES = {
    // Developer & Tech
    'github.com': 'Developer',
    'stackoverflow.com': 'Developer',
    'gitlab.com': 'Developer',
    'bitbucket.org': 'Developer',
    'docker.com': 'Developer',
    'aws.amazon.com': 'Developer',
    'console.aws.amazon.com': 'Developer',
    'azure.microsoft.com': 'Developer',
    'cloud.google.com': 'Developer',
    'firebase.google.com': 'Developer',
    'vercel.com': 'Developer',
    'netlify.com': 'Developer',
    'localhost': 'Developer',
    '127.0.0.1': 'Developer',

    // Work & Productivity
    'docs.google.com': 'Work',
    'drive.google.com': 'Work',
    'mail.google.com': 'Work',
    'calendar.google.com': 'Work',
    'trello.com': 'Work',
    'notion.so': 'Work',
    'slack.com': 'Work',
    'zoom.us': 'Work',
    'microsoft.com': 'Work',
    'office.com': 'Work',
    'salesforce.com': 'Work',
    'atlassian.com': 'Work',
    'jira.com': 'Work',
    'confluence.com': 'Work',
    'linear.app': 'Work',
    'asana.com': 'Work',
    'monday.com': 'Work',
    'figma.com': 'Work',
    'canva.com': 'Work',
    'linkedin.com': 'Work', // Often used for work

    // News & Reading
    'news.google.com': 'News',
    'nytimes.com': 'News',
    'cnn.com': 'News',
    'bbc.com': 'News',
    'bbc.co.uk': 'News',
    'forbes.com': 'News',
    'bloomberg.com': 'News',
    'wsj.com': 'News',
    'medium.com': 'News',
    'substack.com': 'News',
    'techcrunch.com': 'News',
    'theverge.com': 'News',
    'wired.com': 'News',
    'wikipedia.org': 'News', // Broadly reading/research

    // Entertainment & Social
    'youtube.com': 'Entertainment',
    'twitch.tv': 'Entertainment',
    'netflix.com': 'Entertainment',
    'hulu.com': 'Entertainment',
    'disneyplus.com': 'Entertainment',
    'spotify.com': 'Entertainment',
    'twitter.com': 'Social',
    'x.com': 'Social',
    'facebook.com': 'Social',
    'instagram.com': 'Social',
    'tiktok.com': 'Social',
    'reddit.com': 'Social',
    'pinterest.com': 'Social',
    'discord.com': 'Social',
    'whatsapp.com': 'Social',
    'telegram.org': 'Social',

    // Shopping
    'amazon.com': 'Shopping',
    'amazon.co.uk': 'Shopping',
    'amazon.in': 'Shopping',
    'ebay.com': 'Shopping',
    'walmart.com': 'Shopping',
    'target.com': 'Shopping',
    'bestbuy.com': 'Shopping',
    'shopify.com': 'Shopping',
    'etsy.com': 'Shopping',
    'aliexpress.com': 'Shopping',
    'flipkart.com': 'Shopping',
    'myntra.com': 'Shopping',
    'nike.com': 'Shopping',
    'apple.com': 'Shopping', // Often shopping context
};

// Global state to track which tab was last active
// NOTE: In Manifest V3, these variables are reset when the service worker wakes up.
// We must load/save them to storage to maintain state across restarts.
let lastActiveTabId = chrome.tabs.TAB_ID_NONE;
let lastActiveTimestamp = Date.now();

// Helper to load ephemeral state from storage
async function loadAppState() {
    const data = await chrome.storage.local.get(['lastActiveTabId', 'lastActiveTimestamp']);
    lastActiveTabId = data.lastActiveTabId || chrome.tabs.TAB_ID_NONE;
    lastActiveTimestamp = data.lastActiveTimestamp || Date.now();
}

// Helper to save ephemeral state to storage
async function saveAppState() {
    await chrome.storage.local.set({
        lastActiveTabId,
        lastActiveTimestamp
    });
}


// --- Utility Functions ---

function categorizeTab(url) {
    if (!url || url.startsWith('chrome://') || url.startsWith('about:')) {
        return 'Internal/System';
    }
    try {
        const hostname = new URL(url).hostname;
        for (const [keyword, category] of Object.entries(URL_CATEGORIES)) {
            if (hostname.includes(keyword)) {
                return category;
            }
        }
        return 'Other';
    } catch (e) {
        return 'Other';
    }
}

// Loads data from storage
async function loadTabData() {
    const result = await chrome.storage.local.get(TAB_DATA_KEY);
    return result[TAB_DATA_KEY] || {};
}

// Saves data to storage
function saveTabData(data) {
    return chrome.storage.local.set({ [TAB_DATA_KEY]: data });
}

// Updates time spent on the previously active tab
async function updateActiveTime(tabId, timestamp) {
    // Ensure we have the latest state from storage before calculating
    await loadAppState();

    if (tabId === chrome.tabs.TAB_ID_NONE) return;

    const duration = timestamp - lastActiveTimestamp;

    // Only track time if the duration is reasonable (e.g., less than 5 minutes)
    // to account for computer sleep/lock events.
    if (duration > 0 && duration < 300000) {
        const tabData = await loadTabData();
        if (tabData[tabId]) {
            tabData[tabId].totalTimeActive += duration;
        }
        await saveTabData(tabData);
    }

    lastActiveTimestamp = timestamp;
    await saveAppState();
}

// Sets the current active tab's tracking state, used on startup or tab activation
async function setTabActive(tabId) {
    // 1. Set the current tab as the new active tab
    lastActiveTabId = tabId;
    lastActiveTimestamp = Date.now();
    await saveAppState();

    // 2. Update the visit count and last active time in storage for the new tab
    const tabData = await loadTabData();
    if (!tabData[tabId]) {
        // If the tab is new, fetch its full details
        try {
            const tab = await chrome.tabs.get(tabId);
            tabData[tabId] = {
                id: tabId,
                title: tab.title,
                url: tab.url,
                createdAt: Date.now(),
                lastActive: Date.now(),
                visitCount: 1,
                totalTimeActive: 0,
                category: categorizeTab(tab.url)
            };
        } catch (e) {
            console.error("Could not get tab info for ID", tabId, e);
            return;
        }
    } else {
        // Tab already exists in storage: this is a re-activation
        // Increment visitCount only if it was previously 0 (first real visit)
        if (tabData[tabId].visitCount === 0) {
            tabData[tabId].visitCount = 1;
            console.log(`Tab activated for first time: ID=${tabId}, Title=${tabData[tabId].title}`);
        } else {
            // Already visited before, just increment
            tabData[tabId].visitCount += 1;
        }
        tabData[tabId].lastActive = Date.now();
    }
    await saveTabData(tabData);
}

// Function to initialize tracking for ALL open tabs
async function scanAllTabs() {
    try {
        const tabs = await chrome.tabs.query({});
        const tabData = await loadTabData();
        let hasChanges = false;

        for (const tab of tabs) {
            if (!tabData[tab.id]) {
                // Use native lastAccessed time if available, otherwise fallback to now
                // This gives us instant history for existing tabs!
                const lastActive = tab.lastAccessed || Date.now();

                tabData[tab.id] = {
                    id: tab.id,
                    title: tab.title || 'Untitled',
                    url: tab.url || 'about:blank',
                    createdAt: lastActive, // Fix: Use lastActive as proxy for creation time for old tabs
                    lastActive: lastActive,
                    visitCount: 0, // We don't know historical visits, so start at 0
                    totalTimeActive: 0,
                    category: categorizeTab(tab.url || 'about:blank')
                };
                hasChanges = true;
                console.log(`Discovered tab: ID=${tab.id}, Title=${tab.title}, LastActive=${new Date(lastActive).toLocaleTimeString()}`);
            } else {
                // Data Repair: Fix entries where createdAt is impossibly in the future relative to lastActive
                if (tabData[tab.id].createdAt > tabData[tab.id].lastActive) {
                    console.log(`Repairing timestamp for tab ${tab.id}: createdAt was ${tabData[tab.id].createdAt}, fixed to ${tabData[tab.id].lastActive}`);
                    tabData[tab.id].createdAt = tabData[tab.id].lastActive;
                    hasChanges = true;
                }

                // Category Migration: Re-run categorization to update legacy categories (e.g. "Code & Documentation" -> "Developer")
                const newCategory = categorizeTab(tab.url || 'about:blank');
                if (tabData[tab.id].category !== newCategory) {
                    console.log(`Migrating category for tab ${tab.id}: ${tabData[tab.id].category} -> ${newCategory}`);
                    tabData[tab.id].category = newCategory;
                    hasChanges = true;
                }
            }
        }

        if (hasChanges) {
            await saveTabData(tabData);
        }

        // Also ensure we track the currently active tab correctly
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (activeTab) {
            lastActiveTabId = activeTab.id;
            lastActiveTimestamp = Date.now();
            await saveAppState();
        }

    } catch (e) {
        console.error("Error scanning tabs:", e);
    }
}

// --- Listeners for Tracking ---

// Listener for when the service worker starts up
chrome.runtime.onStartup.addListener(scanAllTabs);
// Call once manually in case the service worker restarts mid-session
scanAllTabs();


// Listener for when a tab is created
chrome.tabs.onCreated.addListener(async (tab) => {
    const tabData = await loadTabData();
    if (!tabData[tab.id]) {
        tabData[tab.id] = {
            id: tab.id,
            title: tab.title || 'Untitled',
            url: tab.url || 'about:blank',
            createdAt: Date.now(), // Track when tab was created
            lastActive: Date.now(),
            visitCount: 0, // 0 means never activated
            totalTimeActive: 0,
            category: categorizeTab(tab.url || 'about:blank')
        };
        await saveTabData(tabData);
        console.log(`Tab created: ID=${tab.id}, Title=${tab.title}, VisitCount=0`);
    }
});

// Listener for when a tab is activated (switched to)
chrome.tabs.onActivated.addListener(async (activeInfo) => {
    // 1. Update the time spent on the *previous* active tab
    await updateActiveTime(lastActiveTabId, Date.now());

    // 2. Set the new active tab state
    await setTabActive(activeInfo.tabId);
});

// Listener for when a tab is updated (URL changes)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete') {
        const tabData = await loadTabData();
        if (tabData[tabId]) {
            tabData[tabId].title = tab.title || 'Untitled';
            tabData[tabId].url = tab.url || 'about:blank';
            tabData[tabId].category = categorizeTab(tab.url || 'about:blank');
            await saveTabData(tabData);
        }
    }
});

// Listener for when a tab is closed (clean up storage)
chrome.tabs.onRemoved.addListener(async (tabId) => {
    const tabData = await loadTabData();
    if (tabData[tabId]) {
        delete tabData[tabId];
        await saveTabData(tabData);
    }
    if (lastActiveTabId === tabId) {
        lastActiveTabId = chrome.tabs.TAB_ID_NONE;
        await saveAppState();
    }
});

// --- Analysis Functions (The "30-Minute Check") ---

async function performAnalysis() {
    const tabData = await loadTabData();
    const tabList = Object.values(tabData);

    if (tabList.length === 0) {
        console.log('performAnalysis: no tabs tracked yet');
        return { staleTabs: [], summaryData: [], message: "No tabs tracked yet." };
    }

    console.log(`performAnalysis: tracking ${tabList.length} tabs`);

    // Ensure last tracked tab time is accounted for before analysis
    await loadAppState(); // Load latest state
    await updateActiveTime(lastActiveTabId, Date.now());

    // 1. Identify Stale Tabs
    const now = Date.now();
    tabList.forEach(tab => {
        // Skip tabs that are internal or have very low activity
        if (tab.category === 'Internal/System') {
            tab.stalenessScore = -1; // Exclude from closing
            return;
        }

        const timeSinceLastActiveMs = now - tab.lastActive;

        // Staleness Score: Time since last active, inversely proportional to visit count.
        // Penalty for tabs that haven't been visited many times.
        tab.stalenessScore = timeSinceLastActiveMs / (tab.visitCount || 1);
    });

    // Filter out internal and highly-active/recent tabs
    const closableTabs = tabList
        .filter(tab => tab.stalenessScore > 0)
        .sort((a, b) => b.stalenessScore - a.stalenessScore);

    // Select the top 5 most stale tabs
    const staleTabs = closableTabs.slice(0, Math.min(5, closableTabs.length));


    // 2. Calculate Time-Spending Summary
    let timeSpentByCategory = {};
    let totalActiveTime = 0;

    tabList.forEach(tab => {
        const category = tab.category;
        const time = tab.totalTimeActive;

        timeSpentByCategory[category] = (timeSpentByCategory[category] || 0) + time;
        totalActiveTime += time;
    });

    const summaryData = Object.keys(timeSpentByCategory).map(category => {
        const minutes = Math.round(timeSpentByCategory[category] / 60000);
        const percentage = totalActiveTime > 0
            ? ((timeSpentByCategory[category] / totalActiveTime) * 100).toFixed(1)
            : 0;

        return { category, minutes, percentage: parseFloat(percentage) };
    }).filter(d => d.minutes > 0); // Only show categories with tracked time

    // 3. Merge with live tab data to get 'discarded' status
    const liveTabs = await chrome.tabs.query({});
    const liveTabMap = new Map(liveTabs.map(t => [t.id, t]));

    const enrichedTabs = tabList.map(t => {
        const live = liveTabMap.get(t.id);
        if (!live) return null; // Skip tabs that are no longer open
        return {
            ...t,
            discarded: live.discarded,
            status: live.status
        };
    }).filter(t => t !== null); // Remove nulls

    // Prepare raw domain usage for AI analysis in popup
    const domainUsage = {};
    tabList.forEach(tab => {
        if (tab.totalTimeActive > 0) {
            try {
                const urlObj = new URL(tab.url);
                const domain = urlObj.hostname;
                domainUsage[domain] = (domainUsage[domain] || 0) + tab.totalTimeActive;
            } catch (e) {
                // Ignore invalid URLs
            }
        }
    });

    return { staleTabs, summaryData, allTabs: enrichedTabs, domainUsage };
}

// --- Alarm Setup ---

// Create the recurring alarm when the service worker starts
chrome.alarms.create("periodicCheck", {
    delayInMinutes: CHECK_INTERVAL_MINUTES,
    periodInMinutes: CHECK_INTERVAL_MINUTES
});

// Listener for when the alarm fires
chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === "periodicCheck") {
        const analysisResult = await performAnalysis();
        // Since the background worker is non-UI, it just runs the analysis.
        // The popup will ask for the results when opened.
        console.log(`Periodic check complete: ${analysisResult.staleTabs.length} tabs recommended for closing.`);
    }
});

// --- Message Handling (Communication with Popup.html) ---

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "getAnalysisData") {
        performAnalysis().then(sendResponse);
        return true; // Indicates asynchronous response
    } else if (request.action === "dumpTabData") {
        // Return raw storage contents for debugging
        loadTabData().then(data => {
            console.log('dumpTabData: returning raw data', data);
            sendResponse({ success: true, data });
        }).catch(err => {
            sendResponse({ success: false, error: err?.message || String(err) });
        });
        return true;
    } else if (request.action === "closeTab") {
        chrome.tabs.remove(request.tabId)
            .then(() => {
                sendResponse({ success: true });
            })
            .catch(async (error) => {
                // If tab doesn't exist, it's already closed. Clean up our data.
                if (error.message.includes('No tab with id')) {
                    console.log(`Tab ${request.tabId} already closed, cleaning up storage.`);
                    const data = await loadTabData();
                    if (data[request.tabId]) {
                        delete data[request.tabId];
                        await saveTabData(data);
                    }
                    sendResponse({ success: true }); // Treat as success since desired state (tab closed) is achieved
                } else {
                    sendResponse({ success: false, error: error.message });
                }
            });
        return true;
    } else if (request.action === "closeTabs") {
        // Bulk close multiple tabs
        chrome.tabs.remove(request.tabIds)
            .then(() => {
                sendResponse({ success: true });
            })
            .catch(async (error) => {
                // If some tabs don't exist, clean them up
                if (error.message.includes('No tab with id')) {
                    console.log(`Some tabs in batch already closed, cleaning up storage.`);
                    const data = await loadTabData();
                    let modified = false;
                    // We don't know exactly which one failed from the error message easily in all cases,
                    // but usually it fails on the first invalid one. 
                    // Best approach: verify all requested IDs against actual open tabs or just remove them from storage.
                    // Simpler: just remove all requested IDs from storage since we wanted them gone anyway.
                    for (const id of request.tabIds) {
                        if (data[id]) {
                            delete data[id];
                            modified = true;
                        }
                    }
                    if (modified) await saveTabData(data);
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false, error: error.message });
                }
            });
        return true;
    }
});