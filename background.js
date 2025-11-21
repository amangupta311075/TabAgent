// Storage key for persistent tab data
const TAB_DATA_KEY = 'tabUsageData';
// Time interval for the periodic check (in minutes)
const CHECK_INTERVAL_MINUTES = 30;

// Default category mappings (same as in simulation)
const URL_CATEGORIES = {
    'github.com': 'Code & Documentation',
    'stackoverflow.com': 'Code & Documentation',
    'docs.google.com': 'Work/Writing',
    'trello.com': 'Work/Writing',
    'notion.so': 'Work/Writing',
    'news.google.com': 'News & Media',
    'youtube.com': 'Entertainment/Social',
    'twitter.com': 'Entertainment/Social',
    'facebook.com': 'Entertainment/Social',
    'reddit.com': 'Entertainment/Social',
    'amazon.com': 'Shopping/Casual',
    'wikipedia.org': 'Research/Learning',
};

// Global state to track which tab was last active
let lastActiveTabId = chrome.tabs.TAB_ID_NONE;
let lastActiveTimestamp = Date.now();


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
}

// Sets the current active tab's tracking state, used on startup or tab activation
async function setTabActive(tabId) {
    // 1. Set the current tab as the new active tab
    lastActiveTabId = tabId;
    lastActiveTimestamp = Date.now();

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

// Function to initialize tracking on service worker startup
async function updateInitialActiveTab() {
    try {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (activeTab) {
            // Track the active tab but DON'T increment visitCount on startup
            lastActiveTabId = activeTab.id;
            lastActiveTimestamp = Date.now();
            
            const tabData = await loadTabData();
            if (!tabData[activeTab.id]) {
                // Tab is new, create entry with visitCount=0
                tabData[activeTab.id] = {
                    id: activeTab.id,
                    title: activeTab.title,
                    url: activeTab.url,
                    createdAt: Date.now(),
                    lastActive: Date.now(),
                    visitCount: 0,
                    totalTimeActive: 0,
                    category: categorizeTab(activeTab.url)
                };
                await saveTabData(tabData);
                console.log(`Startup: tracked active tab ID=${activeTab.id}, VisitCount=0`);
            }
        } else {
             // Fallback for cases where no tabs are immediately active (e.g. fresh window)
            lastActiveTabId = chrome.tabs.TAB_ID_NONE;
            lastActiveTimestamp = Date.now();
        }
    } catch (e) {
        console.error("Error setting initial active tab:", e);
    }
}

// --- Listeners for Tracking ---

// Listener for when the service worker starts up
chrome.runtime.onStartup.addListener(updateInitialActiveTab);
// Call once manually in case the service worker restarts mid-session
updateInitialActiveTab();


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

    return { staleTabs, summaryData, allTabs: tabList };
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
                // The onRemoved listener will clean up storage automatically.
                sendResponse({ success: true });
            })
            .catch(error => {
                sendResponse({ success: false, error: error.message });
            });
        return true;
    }
});