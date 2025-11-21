# TabAgent - Chrome Extension

An intelligent Chrome extension that identifies idle and duplicate tabs to help you reclaim system memory. It uses AI to summarize your idle tabs, giving you insights into your browsing habits before you close them.

## Features

- **Track Tab Activity**: Monitors all open tabs, tracking creation time, visit count, and last active time.
- **Identify Zero-Visit Tabs**: Find tabs that were opened but never visited (never clicked).
- **Find Unvisited Tabs**: Discover tabs that haven't been accessed within a configurable number of days (1-30 days).
- **Recent Idle Tabs**: Find tabs opened in the last X days with zero visits using a slider.
- **Activity Summary**: View a donut chart showing time spent by category (Code, Work, Entertainment, etc.).
- **Smart Categorization**: Tabs are automatically categorized based on domain.
- **Close Tabs Easily**: Close individual tabs directly from the popup with one click.
- **Persistent Storage**: Tab activity data is saved in Chrome's local storage.

## Installation

### Manual Installation (Development)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/yourusername/TabAgent.git
   cd TabAgent
   ```

2. Open Chrome and navigate to `chrome://extensions/`

3. Enable **Developer mode** (toggle in top-right corner)

4. Click **"Load unpacked"** and select the `TabAgent` folder

5. The extension will appear in your Chrome toolbar

## File Structure

```
TabAgent/
├── manifest.json          # Extension configuration and permissions
├── background.js          # Service worker (tab tracking, analysis)
├── popup.html             # Popup UI
├── popup.js               # Popup logic and filtering
├── popup.css              # Popup styles
├── chart.min.js           # Chart.js library (local copy)
└── README.md              # This file
```

## How It Works

### Background Service Worker (`background.js`)

- **Tracks all tabs**: Creates, activates, updates, and removes tab entries from storage
- **Counts visits**: Increments `visitCount` only when a tab is actually clicked/activated
- **Categorizes tabs**: Automatically assigns categories (Code & Documentation, Work/Writing, Entertainment/Social, etc.)
- **Performs analysis**: Calculates staleness scores and time spent by category

### Popup UI (`popup.html`, `popup.js`)

- **Show 0-Visit Tabs**: View all tabs that were opened but never clicked
- **Show Unvisited**: Find tabs not accessed within a configurable duration (1-30 days)
- **Slider Filters**: 
  - "Days Idle" slider: Shows tabs opened in last X days with 0 visits
  - "Not Visited In Last X Days": Shows all tabs not accessed recently
- **Activity Chart**: Visualizes time spent by category
- **Close Individual Tabs**: Click "Close" button to remove tabs from browser and storage

## Usage

1. **Open the popup**: Click the TabAgent icon in your Chrome toolbar

2. **Choose a view**:
   - Click **"Get Latest Results"** to see the standard analysis
   - Click **"Show 0-Visit Tabs"** to see tabs you've opened but never clicked
   - Click **"Show Unvisited"** to see tabs not accessed in the last N days

3. **Adjust sliders**:
   - **Days Idle slider** (1-20 days): Find recently opened tabs with 0 visits
   - **Not Visited In Last X Days slider** (1-30 days): Find idle tabs

4. **Close tabs**: Click the red "Close" button next to any tab to remove it

5. **Debug data**: Click **"Dump Data"** to inspect raw storage (opens console logs)

## Data Stored Per Tab

Each tracked tab stores:
- `id`: Chrome tab ID
- `title`: Tab title
- `url`: Tab URL
- `createdAt`: Timestamp when tab was created
- `lastActive`: Timestamp of last activation
- `visitCount`: Number of times tab was clicked/activated
- `totalTimeActive`: Milliseconds spent on tab
- `category`: Automatically assigned category

## Category Mappings

- **Code & Documentation**: github.com, stackoverflow.com
- **Work/Writing**: docs.google.com, trello.com, notion.so
- **News & Media**: news.google.com
- **Entertainment/Social**: youtube.com, twitter.com, facebook.com, reddit.com
- **Shopping/Casual**: amazon.com
- **Research/Learning**: wikipedia.org
- **Other**: All other sites
- **Internal/System**: chrome://, about:*, etc.

## Manifest V3 Compliance

This extension uses Chrome's Manifest V3 and includes:
- Content Security Policy (CSP) for secure external resources
- Service Worker for background processing
- Chrome Storage API for persistent data

## Known Limitations

- Does not track incognito tabs (Chrome API limitation)
- Does not track extension pages (chrome://, about:*, etc. are excluded from analysis)
- Visit count increments only on tab activation (not on page refresh/reload within same tab)

## Future Enhancements

- AI-powered summarization of tab content
- Automatic tab cleanup based on idle duration
- Export activity reports
- Cross-device sync
- Tab groups management
- Smart recommendations for closing tabs

## Contributing

Contributions are welcome! Please feel free to submit pull requests or open issues.

## License

This project is open source and available under the MIT License.

## Support

For issues, questions, or suggestions, please open an issue on GitHub.

---

**Made with ❤️ to help you manage your tabs efficiently!**
