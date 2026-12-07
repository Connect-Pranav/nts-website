import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const PARENT_FOLDER_ID = '1gGDO_CkexwlrX1IgkRCQzhvHIydKjDtj'; // NTS_YT_Shorts in Drive
const STAGING_DIR = 'C:\\Users\\User\\.gemini\\antigravity\\scratch\\drive_staging\\YT_Shorts';

if (!fs.existsSync(STAGING_DIR)) {
  fs.mkdirSync(STAGING_DIR, { recursive: true });
}

const SHORTS = [
  {
    date: '2026-11-23',
    dayNumber: 1,
    folderName: '01_2026-11-23_Claude_Code_Workflow',
    topic: "You're Using Claude Code Wrong",
    category: 'Work Automation',
    hook: "If you're using Claude Code just to ask questions, you're using a Ferrari to go grocery shopping.",
    angle: 'Stop chatting with code models. Let them build full file systems, execute tests, and refactor whole repos in terminal.',
    duration: 45,
    title: "You're Using Claude Code Wrong #Shorts",
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Split screen: developer typing questions into a web chatbot vs terminal running autonomous test-driven refactoring.',
        screenText: 'Stop Chatting.\nStart Executing.',
        voiceover: "If you're using Claude Code just to ask questions, you're using a Ferrari to go grocery shopping.",
        prompt: 'Split screen comparison, left side messy web browser chat with generic AI, right side sleek terminal with cyan glowing text running tests, cyberpunk minimalist tech aesthetic, 9:16 vertical, photorealistic, 8k resolution',
        camera: 'Zoom in on right terminal',
        transition: 'Whip pan right',
      },
      {
        scene: 2,
        duration: 10,
        visual: 'Terminal running fast CLI agent: inspecting git diff, reading repository files, executing test suites.',
        screenText: 'CLI Agent > Web Chat\nAutonomous Repo Execution',
        voiceover: "Most professionals copy-paste code back and forth into browser tabs. But Claude Code is a terminal agent. You don't ask it what to do—you give it an outcome, and it inspects the repo, runs your tests, and fixes failures itself.",
        prompt: 'Close up on high-tech terminal monitor displaying automated git commit and passing unit tests, neon teal accents, dark carbon fiber desk, shallow depth of field, 9:16 vertical composition',
        camera: 'Slow downward tilt',
        transition: 'Hard cut',
      },
      {
        scene: 3,
        duration: 12,
        visual: '3D diagram of the NTS Agentic Loop: System Rules -> File Tree Inspection -> Test Runner -> Auto-Fix -> Git Commit.',
        screenText: 'The NTS 3-Step Setup:\n1. Define .claude.md\n2. Provide npm test\n3. Enable Subagents',
        voiceover: "Here is the exact 3-step setup we run at NTS: First, define your project rules in a single config file. Second, give it your test command so it has ground truth. Third, enable subagents so it spins up parallel workers to fix bugs without hallucinating.",
        prompt: 'Futuristic 3D holographic architecture diagram floating in dark space showing 4 connected nodes glowing in cyan and gold, sleek UI labels, high tech product design, 9:16 vertical',
        camera: 'Orbital rotation around diagram',
        transition: 'Light flash dissolve',
      },
      {
        scene: 4,
        duration: 10,
        visual: 'Montage of 60 tests turning green in 12 seconds with clean automated git commit summary.',
        screenText: '60 Tests Passed in 12s\nZero Manual Copy-Paste',
        voiceover: "Stop treating AI like an intern you have to baby-sit. Treat it like a junior engineer with direct access to your test harness.",
        prompt: 'Futuristic dashboard metrics showing 100% test pass rate with bright green and electric cyan glowing indicators, sleek typography, clean dark mode UI, 9:16 vertical',
        camera: 'Dynamic push forward',
        transition: 'Quick glitch transition',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS signature dark tech card with glowing cyan and gold logo, subscribe button pulse.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe for Daily AI Playbooks',
        voiceover: "Subscribe to NIKHILs TECH Studio for the daily AI automation playbook. Link to the setup prompt in bio.",
        prompt: 'NIKHILs TECH Studio luxury brand card on dark brushed metal with radiant cyan neon rim lighting, golden accent particles, high-end tech presentation, 9:16 vertical',
        camera: 'Gentle pull back',
        transition: 'Fade to black',
      },
    ],
    hashtags: ['#Shorts', '#ClaudeCode', '#AIAutomation', '#DevOps', '#NIKHILsTECHStudio', '#CodingWithAI'],
    pinnedComment: '🚀 What task in your workflow takes the most repetitive time? Drop it below and we will build the autonomous CLI playbook for it tomorrow.',
  },
  {
    date: '2026-11-24',
    dayNumber: 2,
    folderName: '02_2026-11-24_ChatGPT_Executive_Emails',
    topic: 'Stop Asking ChatGPT to Write Emails (Do This Instead)',
    category: 'Productivity',
    hook: 'If your ChatGPT prompts start with "Write an email to...", you are wasting 90% of its power.',
    angle: 'How to give ChatGPT raw meeting transcripts or CRM notes to extract decisions and auto-draft action items with zero fluff.',
    duration: 45,
    title: 'Stop Asking ChatGPT to Write Emails #Shorts',
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Crumpled paper animation or boring corporate email with buzzwords being crossed out with bright red neon X.',
        screenText: 'Stop Prompting:\n"Write an email to..."',
        voiceover: 'If your ChatGPT prompts start with "Write an email to...", you are wasting 90% of its power.',
        prompt: 'Boring corporate inbox on glass screen with generic buzzwords bursting into digital dust, replaced by sleek cyan terminal, 9:16 vertical, hyper-realistic lighting',
        camera: 'Rapid zoom in',
        transition: 'Shatter transition',
      },
      {
        scene: 2,
        duration: 11,
        visual: 'Messy 30-minute Zoom transcript or WhatsApp audio notes fed into prompt box with clean extraction prompt.',
        screenText: 'Raw Transcript In ->\nExecutive Bullets Out',
        voiceover: 'Everyone gets fluffy, robotic emails because they prompt from scratch. Instead, feed it your raw meeting transcript or messy WhatsApp voice-note notes and use this constraint: Extract only decisions made, owner, and deadline.',
        prompt: 'Messy audio waveform transforming into clean glowing bullet points on a graphite tablet, high precision interface, 9:16 vertical',
        camera: 'Pan down across transcript',
        transition: 'Slide up',
      },
      {
        scene: 3,
        duration: 12,
        visual: 'Comparison: 4 paragraphs of generic AI fluff vs 3 laser-sharp executive bullets that got client sign-off.',
        screenText: 'Executive Format:\n1. Decision\n2. Next Action\n3. Due Date',
        voiceover: 'Executive communication is not about length—it is about signal-to-noise ratio. Three precise bullets get signed off in 30 seconds; two paragraphs of AI politeness get ignored.',
        prompt: 'Two floating holographic tablets: Left shows red cluttered text, right shows glowing crisp golden bullets with verified status badges, 9:16 vertical',
        camera: 'Split screen tracking',
        transition: 'Wipe right',
      },
      {
        scene: 4,
        duration: 9,
        visual: 'Template prompt shown with copy-paste icon highlighting key variables: Role, Tone, Constraints.',
        screenText: 'Prompt Template:\n"Draft as VP Ops:\nNo greetings, 3 bullets max"',
        voiceover: 'Steal our exact template prompt in the pinned comment. Save it in your keyboard shortcuts and save 5 hours every single week.',
        prompt: 'Sleek smartphone interface copying a gold glowing prompt template with smooth tactile UI animation, 9:16 vertical',
        camera: 'Macro close-up on phone screen',
        transition: 'Dissolve',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS logo and community CTA with glowing dark theme.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe for Daily AI Workflows',
        voiceover: 'Learn. Practice. Simulate. Grow. Subscribe to NIKHILs TECH Studio for the daily AI playbook.',
        prompt: 'Minimalist luxury tech studio outro card, dark teal background with golden light leak and glowing typography, 9:16 vertical',
        camera: 'Pull back slowly',
        transition: 'Fade to black',
      },
    ],
    hashtags: ['#Shorts', '#ProductivityHacks', '#ChatGPT', '#ExecutivePresence', '#AIForWork', '#NIKHILsTECHStudio'],
    pinnedComment: '⚡ Here is the exact prompt: "Review this raw meeting transcript. Extract: 1. Decisions agreed upon, 2. Owner per item, 3. Hard deadline. Format as 3 bullets max for senior management."',
  },
  {
    date: '2026-11-25',
    dayNumber: 3,
    folderName: '03_2026-11-25_Sales_Lead_Research',
    topic: 'How Sales Teams Automate Lead Research in 60 Seconds',
    category: 'Sales & Growth',
    hook: 'Sales reps spend 15 hours a week digging through LinkedIn profiles. Here is the 60-second automated fix.',
    angle: 'Using automated web scraping + AI synthesis to create hyper-personalized outreach summaries before every call.',
    duration: 45,
    title: 'Automate Sales Lead Research in 60 Seconds #Shorts',
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Stressed sales rep staring at 15 open browser tabs of LinkedIn, company press releases, and SEC filings.',
        screenText: '15 Hours a Week\nLost in Manual Research',
        voiceover: 'Sales reps spend 15 hours a week digging through LinkedIn profiles before calls. Here is the 60-second automated fix.',
        prompt: 'Overwhelmed professional sitting in front of 4 monitors with hundreds of open tabs, dramatic moody lighting, deep navy and orange contrasts, 9:16 vertical',
        camera: 'Quick zoom in on tired face',
        transition: 'Digital flash',
      },
      {
        scene: 2,
        duration: 11,
        visual: 'Single company URL entered into automated tool -> AI extracts key quarterly initiatives, hiring pain points, and tech stack.',
        screenText: 'Input: 1 Company URL\nOutput: 3 Pain Points + Tech Stack',
        voiceover: 'Instead of manually clicking through their blog and hiring page, connect an AI workflow to their domain. In seconds, it surfaces their top 3 quarterly priorities, recent executive hires, and exact software tools.',
        prompt: 'Futuristic data scanner scanning a company website and producing a clean holographic breakdown of revenue, hiring trends, and tech stack, 9:16 vertical',
        camera: 'Pan across incoming data streams',
        transition: 'Smooth slide',
      },
      {
        scene: 3,
        duration: 12,
        visual: 'The 1-page Lead Dossier: Prospect Name, Trigger Event, Icebreaker Hook, Proposed Solution.',
        screenText: 'The 60s Lead Dossier:\n• Trigger Event\n• Exact Pain Point\n• Custom Icebreaker',
        voiceover: 'Now your sales reps get a 1-page dossier 5 minutes before every discovery call. No generic pitch. You mention their exact bottleneck and how you solve it.',
        prompt: 'High-end executive CRM card floating in mid-air displaying a completed prospect dossier with green match percentage badge, 9:16 vertical',
        camera: 'Tilt up to highlight icebreaker hook',
        transition: 'Card flip',
      },
      {
        scene: 4,
        duration: 9,
        visual: 'Outreach response rate climbing from 2% to 28% on an animated neon growth chart.',
        screenText: 'Response Rate:\n2% ➔ 28% Reply Rate',
        voiceover: 'Personalized relevance beats volume every single time. Our teams saw reply rates jump from 2 percent to 28 percent.',
        prompt: 'Glowing vertical bar graph shooting upward with golden sparks, dark teal background, futuristic financial UI aesthetics, 9:16 vertical',
        camera: 'Follow the rising curve',
        transition: 'Zoom burst',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS logo with call to action.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe for Sales Automation',
        voiceover: 'Learn. Practice. Simulate. Grow. Subscribe to NIKHILs TECH Studio for the full sales automation architecture.',
        prompt: 'Sleek luxury NTS branding card on textured obsidian surface with pulsing cyan glow, 9:16 vertical',
        camera: 'Slow dolly back',
        transition: 'Fade to black',
      },
    ],
    hashtags: ['#Shorts', '#B2BSales', '#LeadGeneration', '#SalesAutomation', '#AIForSales', '#NIKHILsTECHStudio'],
    pinnedComment: '🎯 Want the n8n / Python lead research blueprint? Drop "LEAD" in the comments and we will DM you the architecture.',
  },
  {
    date: '2026-11-26',
    dayNumber: 4,
    folderName: '04_2026-11-26_Operations_Manager_AI',
    topic: 'The 3 AI Prompts Every Operations Manager Needs',
    category: 'Operations',
    hook: 'Operations managers: stop drowning in daily status reports. These 3 prompts do your weekly review in 4 minutes.',
    angle: 'Extracting SLA bottlenecks, missed milestones, and vendor delays straight from unformatted team updates.',
    duration: 45,
    title: '3 AI Prompts for Operations Managers #Shorts',
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Desk overflowing with Slack notifications, unread tickets, and multiple sprint boards.',
        screenText: 'Drowning in Daily Reports?\nFix It in 4 Minutes.',
        voiceover: 'Operations managers: stop drowning in daily status updates. These three prompts do your entire weekly review in four minutes.',
        prompt: 'Frustrated operations director surrounded by floating holographic warning signs, missed SLA badges, and red notification counts, 9:16 vertical',
        camera: 'Dolly forward toward screen',
        transition: 'Glitch swipe',
      },
      {
        scene: 2,
        duration: 11,
        visual: 'Prompt 1 in action: Bottleneck Detector. Highlighting root causes of sprint delays.',
        screenText: 'Prompt 1: Bottleneck Detector\nIsolates the 1 Blocker Causing 80% of Delays',
        voiceover: 'Prompt number one: The Bottleneck Detector. Paste your unformatted team updates and ask AI to identify the single dependency causing 80 percent of stalled tickets.',
        prompt: 'Glowing network diagram highlighting a single red choke point among dozens of smooth cyan nodes, clean engineering aesthetic, 9:16 vertical',
        camera: 'Macro focus on the red bottleneck node',
        transition: 'Smooth slide',
      },
      {
        scene: 3,
        duration: 11,
        visual: 'Prompt 2 in action: SLA Risk Radar. Predicting tickets likely to breach before they happen.',
        screenText: 'Prompt 2: SLA Risk Radar\nPredicts Breaches 48 Hours Ahead',
        voiceover: 'Prompt number two: The SLA Risk Radar. It flags tickets with stagnant activity before they breach compliance deadlines, not after.',
        prompt: 'Futuristic circular radar screen sweeping across active project tickets with yellow early-warning alerts, 9:16 vertical',
        camera: 'Rotational camera movement',
        transition: 'Wipe left',
      },
      {
        scene: 4,
        duration: 10,
        visual: 'Prompt 3 in action: Executive Synthesis. 1-page board-ready update.',
        screenText: 'Prompt 3: Executive Synthesis\nRaw Jira Dump ➔ Board-Ready One-Pager',
        voiceover: 'Prompt number three: Executive Synthesis. Turns messy raw ticket logs into a board-ready one-pager with wins, risks, and next-week priorities.',
        prompt: 'Clean minimalist executive summary document folding into a neat mobile card with clear green progress bars, 9:16 vertical',
        camera: 'Tilt down across the card',
        transition: 'Dissolve',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS logo and subscription prompt.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe for Operations AI',
        voiceover: 'Copy all three prompts from the pinned comment. Subscribe to NIKHILs TECH Studio to automate your operations.',
        prompt: 'NIKHILs TECH Studio dark graphite closing slate with gold accent sparks and electric cyan tagline, 9:16 vertical',
        camera: 'Dolly out',
        transition: 'Fade out',
      },
    ],
    hashtags: ['#Shorts', '#OperationsManagement', '#AIProductivity', '#ProcessOptimization', '#NIKHILsTECHStudio'],
    pinnedComment: '📋 All 3 Operations Prompts are pasted in our community link in bio. Bookmark this video so you have them for Monday morning standup!',
  },
  {
    date: '2026-11-27',
    dayNumber: 5,
    folderName: '05_2026-11-27_Spreadsheet_Executive_Summary',
    topic: 'Turn Any Messy Spreadsheet into an Executive Summary with Gemini',
    category: 'Finance & Analytics',
    hook: 'Your boss does not want to read 40 columns in Excel. Here is how Gemini in Google Workspace summarizes it in 3 bullets.',
    angle: 'Data structuring, anomaly detection, and visual narrative generation directly from raw CSVs.',
    duration: 45,
    title: 'Turn Messy Spreadsheets into Executive Summaries #Shorts',
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Massive, unreadable Excel spreadsheet with 50 columns of tiny numbers.',
        screenText: 'Nobody Wants to Read\n40 Columns in Excel.',
        voiceover: 'Your boss does not want to read 40 columns in Excel. Here is how Gemini in Google Workspace turns it into three bullets in ten seconds.',
        prompt: 'Endless labyrinth of glowing grid cells and tiny numbers overwhelming the viewer, dramatic isometric perspective, 9:16 vertical',
        camera: 'Rapid pan over endless rows',
        transition: 'Zoom crush',
      },
      {
        scene: 2,
        duration: 11,
        visual: 'Gemini side panel in Google Sheets opening: asking for revenue anomalies and margin leaks.',
        screenText: 'Gemini in Sheets:\n"Find the 3 biggest margin leaks"',
        voiceover: 'Click the Gemini side panel in Google Sheets. Don’t ask for formulas. Ask for business insights: "Which department had the biggest percentage cost overrun, and why?"',
        prompt: 'Sleek Google Sheets UI with radiant Gemini star icon pulsing, illuminating row 34 in bright gold highlight, 9:16 vertical',
        camera: 'Focus on AI prompt box',
        transition: 'Smooth slide',
      },
      {
        scene: 3,
        duration: 11,
        visual: 'Instant anomaly detection: highlighting $42,000 double billing error.',
        screenText: 'Instant Anomaly Detection:\n$42K Vendor Duplicate Flagged',
        voiceover: 'It immediately flags the anomalies—like an unexpected duplicate invoice or a vendor rate spike that human eyes miss when skimming.',
        prompt: 'Magnifying glass effect over data cell turning warning amber, showing side-by-side duplicate vendor entries, 9:16 vertical',
        camera: 'Dolly forward to anomaly card',
        transition: 'Wipe right',
      },
      {
        scene: 4,
        duration: 10,
        visual: 'Executive presentation slide auto-generated with chart and key takeaways.',
        screenText: 'Raw Data ➔ Executive Slide\nCharts + Takeaways in 10s',
        voiceover: 'Then ask it to draft the executive email. You get clean financial takeaways with the exact numbers cited—zero manual math.',
        prompt: '3D financial chart floating above laptop keyboard with crisp glowing trendlines, executive summary cards, 9:16 vertical',
        camera: 'Orbiting camera around 3D chart',
        transition: 'Quick fade',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS logo and brand promise.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe for Daily AI Analytics',
        voiceover: 'Learn. Practice. Simulate. Grow. Subscribe to NIKHILs TECH Studio for practical workplace AI.',
        prompt: 'NIKHILs TECH Studio brand outro in dark mode with gold and cyan lighting accents, 9:16 vertical',
        camera: 'Pull back',
        transition: 'Fade to black',
      },
    ],
    hashtags: ['#Shorts', '#GoogleSheets', '#GeminiAI', '#ExcelTips', '#FinanceAI', '#NIKHILsTECHStudio'],
    pinnedComment: '📊 Want the top 5 Gemini in Sheets prompts for financial analysis? Link in bio to grab the cheat sheet.',
  },
  {
    date: '2026-11-28',
    dayNumber: 6,
    folderName: '06_2026-11-28_Context_Engineering',
    topic: 'Why Prompt Engineering is Dead (And Context Engineering Won)',
    category: 'AI Strategy',
    hook: 'Forget 500-word magical prompts. If your AI gives bad answers, your context is broken.',
    angle: 'Why providing real system files, examples, and rules beats fancy prompt phrasing every single time.',
    duration: 45,
    title: 'Prompt Engineering is Dead. Context Won. #Shorts',
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Someone obsessively editing a giant 500-word prompt with "You are an expert, think step by step" being deleted.',
        screenText: 'Prompt Engineering is Dead.\nContext Engineering Won.',
        voiceover: 'Forget 500-word magical prompts. If your AI is giving you generic, lazy answers, your prompt is not the problem—your context is.',
        prompt: 'Neon text "Prompt Engineering" fading out and being replaced by bold electric cyan "Context Engineering", high tech typography, 9:16 vertical',
        camera: 'Snap zoom',
        transition: 'Digital dissolve',
      },
      {
        scene: 2,
        duration: 11,
        visual: 'Illustration: Shallow prompt vs Rich context repository (schemas, style guide, approved examples).',
        screenText: 'Context Stack:\n• Approved Gold Examples\n• Project Schema & Boundaries\n• Exact Negative Rules',
        voiceover: 'Prompt engineering was trying to convince the model with fancy adjectives. Context engineering gives the model ground truth: your actual brand voice guide, three approved past examples, and strict negative constraints.',
        prompt: 'Layered holographic glass plates assembling into a solid data foundation: Rules, Examples, Schema, and Ground Truth, 9:16 vertical',
        camera: 'Isometric vertical stacking animation',
        transition: 'Slide up',
      },
      {
        scene: 3,
        duration: 11,
        visual: 'Side by side output: Fancy prompt gives hallucinated generic essay; Context-engineered prompt gives production-ready code.',
        screenText: 'Generic Fluff vs Production Output\nPrecision Comes from Context',
        voiceover: 'With proper context, a 1-sentence prompt outperforms a 300-word prompt every time, because the model already knows who you are, what good looks like, and what never to do.',
        prompt: 'Split comparison of two documents: Left is full of red strike-throughs and fluffy text, right is clean, precise, and verified with green badge, 9:16 vertical',
        camera: 'Slow tracking shot',
        transition: 'Wipe down',
      },
      {
        scene: 4,
        duration: 10,
        visual: 'Visualizing an NTS Brand Brain / Knowledge Base powering autonomous agents.',
        screenText: 'Build Your Context Engine:\nFeed Ground Truth, Not Fluff',
        voiceover: 'Stop wasting time memorizing magic prompt words. Start organizing your company knowledge into structured context files.',
        prompt: 'Glowing central AI brain core connecting to folders labeled "Brand", "Rules", and "Metrics", pulsating with intelligent energy, 9:16 vertical',
        camera: 'Dolly in toward glowing core',
        transition: 'Flash cut',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS outro card.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe for AI Strategy',
        voiceover: 'Learn. Practice. Simulate. Grow. Subscribe to NIKHILs TECH Studio for real AI engineering playbooks.',
        prompt: 'NIKHILs TECH Studio sleek obsidian closing screen with laser cyan accent lines and gold typography, 9:16 vertical',
        camera: 'Gentle pull back',
        transition: 'Fade to black',
      },
    ],
    hashtags: ['#Shorts', '#AIStrategy', '#PromptEngineering', '#ContextEngineering', '#AgenticAI', '#NIKHILsTECHStudio'],
    pinnedComment: '🧠 How do you structure your AI context? Do you use system prompts, knowledge bases, or MCP? Let us know in the comments!',
  },
  {
    date: '2026-11-29',
    dayNumber: 7,
    folderName: '07_2026-11-29_Build_First_Business_Agent',
    topic: 'Build Your First Business Agent in 15 Minutes without Coding',
    category: 'Agentic AI',
    hook: 'You do not need to be a Python engineer to build an AI agent that works for your business while you sleep.',
    angle: 'Creating a specialized customer screening or HR resume triaging agent with clear instructions and tools.',
    duration: 45,
    title: 'Build a Business AI Agent in 15 Minutes #Shorts',
    scenes: [
      {
        scene: 1,
        duration: 6,
        visual: 'Split screen: Complex Python code scrolling vs simple intuitive agent builder with clear role, goal, and tools.',
        screenText: 'No Python Needed.\nBuild an Agent in 15 Mins.',
        voiceover: 'You do not need to be a software engineer to build an AI agent that works for your business while you sleep.',
        prompt: 'Split view: Left shows daunting intimidating code, right shows sleek intuitive drag-and-drop agent builder glowing in teal and gold, 9:16 vertical',
        camera: 'Quick zoom to the agent interface',
        transition: 'Whip pan',
      },
      {
        scene: 2,
        duration: 11,
        visual: 'The 3 ingredients of any agent: Role & Identity, Memory/Knowledge, and Tool Access (Email, CRM, Sheets).',
        screenText: 'An Agent Needs 3 Things:\n1. Role & Boundaries\n2. Knowledge\n3. Action Tools',
        voiceover: 'Every business agent only needs three things: First, a specific role with clear boundaries. Second, reference documents for memory. And third, access to tools—like sending an email or updating a sheet.',
        prompt: 'Three 3D puzzle modules sliding together: Role badge, Brain memory chip, and Action tool wrench, snapping into a unified autonomous bot, 9:16 vertical',
        camera: 'Orbiting dynamic angle',
        transition: 'Snap cut',
      },
      {
        scene: 3,
        duration: 12,
        visual: 'Example in action: Incoming customer lead inquiry -> Agent checks qualification criteria -> Auto-books calendar call.',
        screenText: 'Live Example:\nLead In ➔ Qualify ➔ Book Meeting',
        voiceover: 'Here is a live example: When a lead submits an inquiry, the agent checks if they match your ideal customer profile. If yes, it emails them your Calendly link. If not, it politely sends self-service resources.',
        prompt: 'Animated workflow sequence: Inbound notification -> Green qualification tick -> Instant calendar invite scheduled automatically, 9:16 vertical',
        camera: 'Follow the flow arrow down',
        transition: 'Smooth slide',
      },
      {
        scene: 4,
        duration: 9,
        visual: 'Human in the loop approval dashboard: "Approve 4 actions" with single tap.',
        screenText: 'Human-in-the-Loop:\nYou Stay in Full Control',
        voiceover: 'And you keep full control: set it to request your approval on mobile before any sensitive action is dispatched.',
        prompt: 'Smartphone notification showing "Telegram Approval: Dispatch Email to Acme Corp? [Approve] [Reject]" with glowing button, 9:16 vertical',
        camera: 'Close up on tap approval',
        transition: 'Haptic pulse animation',
      },
      {
        scene: 5,
        duration: 7,
        visual: 'NTS logo and subscribe prompt.',
        screenText: 'NIKHILs TECH Studio\nLearn. Practice. Simulate. Grow.\nSubscribe to Build Agents',
        voiceover: 'Learn. Practice. Simulate. Grow. Subscribe to NIKHILs TECH Studio and start building your autonomous workforce today.',
        prompt: 'Final luxury outro slate for NIKHILs TECH Studio with radiant cyan aura and gold metallic typography, 9:16 vertical',
        camera: 'Slow pull out',
        transition: 'Fade to black',
      },
    ],
    hashtags: ['#Shorts', '#AIAgents', '#AutomationWithoutCode', '#AgenticAI', '#SmallBusinessAI', '#NIKHILsTECHStudio'],
    pinnedComment: '🤖 Ready to build your first agent? Watch our full 15-minute tutorial on YouTube. Link in channel bio!',
  },
];

console.log(`Starting generation of ${SHORTS.length} date-wise YouTube Shorts content packages...`);

for (const s of SHORTS) {
  const shortDir = path.join(STAGING_DIR, s.folderName);
  if (!fs.existsSync(shortDir)) {
    fs.mkdirSync(shortDir, { recursive: true });
  }

  // 1. Script & Voiceover
  const scriptContent = `# NIKHILs TECH Studio — YouTube Short
## Date: ${s.date} (Day ${s.dayNumber})
## Topic: ${s.topic}
## Category: ${s.category}
## Target Duration: ${s.duration} seconds
## Aspect Ratio: 9:16 (1080x1920)

---

### Brand Positioning
- **Brand**: NIKHILs TECH Studio
- **Tagline**: Learn. Practice. Simulate. Grow.
- **Voiceover Specification**:
  - Voice: Male, Natural Indian English
  - Tone: Calm, intelligent, authoritative, documentary pacing
  - Cadence: Fast but articulate, zero fluff

---

### Hook (0:00 - 0:06)
> "${s.hook}"

---

### Scene-by-Scene Breakdown

${s.scenes.map((sc) => `#### Scene ${sc.scene} (${sc.duration}s)
- **On-Screen Text**:
\`\`\`
${sc.screenText}
\`\`\`
- **Voiceover**: "${sc.voiceover}"
- **Visual Direction**: ${sc.visual}
- **Camera Movement**: ${sc.camera}
- **Transition**: ${sc.transition}
- **Midjourney / Flux AI Prompt**:
  \`${sc.prompt}\`
`).join('\n\n')}

---

### Complete Voiceover Script (Continuous for TTS / Voice Actor)
"${s.scenes.map((sc) => sc.voiceover).join(' ')}"
`;
  fs.writeFileSync(path.join(shortDir, '01_Scene_Script_and_Voiceover.md'), scriptContent, 'utf-8');

  // 2. Storyboard & Prompts
  const storyboardContent = `# 9:16 Storyboard & AI Generation Prompts
## ${s.title}
## Date: ${s.date}

| Scene | Duration | Camera | Transition | Key On-Screen Text | AI Video/Image Generation Prompt |
|---|---|---|---|---|---|
${s.scenes.map((sc) => `| ${sc.scene} | ${sc.duration}s | ${sc.camera} | ${sc.transition} | ${sc.screenText.replace(/\n/g, ' ')} | ${sc.prompt} |`).join('\n')}

### Color Palette Specification:
- Primary Dark: \`#03191d\`
- Surface Graphite: \`#072428\`
- Brand Cyan Accent: \`#27e6f0\`
- Secondary Gold Accent: \`#e9c77d\`
- Clean White Text: \`#ffffff\`
`;
  fs.writeFileSync(path.join(shortDir, '02_9x16_Storyboard_and_Visual_Prompts.md'), storyboardContent, 'utf-8');

  // 3. YouTube Shorts Production Package JSON
  const prodPackage = {
    short_id: `short_${s.date.replace(/-/g, '')}`,
    date: s.date,
    day_number: s.dayNumber,
    topic: s.topic,
    category: s.category,
    hook: s.hook,
    angle: s.angle,
    duration_sec: s.duration,
    metadata: {
      youtube_title: s.title,
      description: `${s.hook}\n\nIn this video:\n${s.angle}\n\nLearn. Practice. Simulate. Grow.\nSubscribe to @NIKHILsTECHStudio for daily AI automation playbooks.\n\n${s.hashtags.join(' ')}`,
      tags: s.hashtags,
      category_id: '27',
      pinned_comment: s.pinnedComment,
    },
    technical_specs: {
      resolution: '1080x1920',
      aspect_ratio: '9:16',
      fps: 30,
      video_codec: 'H.264',
      audio_codec: 'AAC',
      audio_loudness: '-14 LUFS',
      color_space: 'Rec. 709',
    },
    scenes: s.scenes,
  };
  fs.writeFileSync(path.join(shortDir, '03_YouTube_Shorts_Production_Package.json'), JSON.stringify(prodPackage, null, 2), 'utf-8');

  // 4. Canva 9:16 Design Specification JSON
  const canvaSpec = {
    template: 'NTS-9x16-Shorts-Cover-V1',
    dimensions: '1080x1920',
    layers: [
      { name: 'Background', type: 'gradient', colors: ['#03191d', '#072428'] },
      { name: 'Category Tag', type: 'pill', content: s.category.toUpperCase(), bg: '#27e6f0', text: '#03191d', font: 'Montserrat ExtraBold' },
      { name: 'Headline Hook', type: 'text', content: s.hook, color: '#ffffff', font: 'Geist Bold', size: 68 },
      { name: 'Visual Asset', type: 'placeholder', prompt: s.scenes[0].prompt, dimensions: '1080x1080' },
      { name: 'Brand Watermark', type: 'text', content: 'NIKHILs TECH Studio · @NIKHILsTECHStudio', color: '#e9c77d', font: 'Geist Medium', size: 28 },
    ],
    brand_kit: {
      primary: '#03191d',
      accent_cyan: '#27e6f0',
      accent_gold: '#e9c77d',
    },
  };
  fs.writeFileSync(path.join(shortDir, '04_Canva_9x16_Design_Specification.json'), JSON.stringify(canvaSpec, null, 2), 'utf-8');

  // 5. Publishing Metadata & Captions
  const pubMetadata = `# Publishing Metadata & Caption Timeline
## ${s.title}
## Scheduled Date: ${s.date}

### Title (<60 characters):
\`${s.title}\`

### Description:
\`\`\`
${s.hook}

${s.angle}

Learn. Practice. Simulate. Grow.
Subscribe to NIKHILs TECH Studio for daily AI blueprints.

${s.hashtags.join(' ')}
\`\`\`

### Pinned Engagement Comment:
> ${s.pinnedComment}

### Hashtags:
${s.hashtags.map((h) => `- \`${h}\``).join('\n')}

### Timed Captions (.SRT / .VTT reference):
${s.scenes.map((sc, idx) => {
  const start = idx * 8;
  const end = (idx + 1) * 8;
  return `${idx + 1}\n00:00:${String(start).padStart(2, '0')},000 --> 00:00:${String(end).padStart(2, '0')},000\n${sc.screenText.replace(/\n/g, ' ')}\n`;
}).join('\n')}
`;
  fs.writeFileSync(path.join(shortDir, '05_Publishing_Metadata_and_Captions.md'), pubMetadata, 'utf-8');
}

// Create master index file
const indexContent = `# NIKHILs TECH Studio — 7-Day YouTube Shorts Production Master
## Curriculum: Practical AI Education
**Target Project Drive**: [https://drive.google.com/drive/project/10mo_W1Z-wyXS1yeqFIeFBJJ4J2hT0xza](https://drive.google.com/drive/project/10mo_W1Z-wyXS1yeqFIeFBJJ4J2hT0xza)
**Root Drive Folder**: \`NTS_YT_Shorts\` (\`${PARENT_FOLDER_ID}\`)
**Generated On**: ${new Date().toISOString()}

---

## 7-Day Production Schedule & Folders

| Day | Date | Category | Topic & Hook | Files Included |
|---|---|---|---|---|
${SHORTS.map((s) => `| **Day ${s.dayNumber}** | \`${s.date}\` | **${s.category}** | **${s.topic}**<br>_${s.hook}_ | \`01_Scene_Script_and_Voiceover.md\`<br>\`02_9x16_Storyboard_and_Visual_Prompts.md\`<br>\`03_YouTube_Shorts_Production_Package.json\`<br>\`04_Canva_9x16_Design_Specification.json\`<br>\`05_Publishing_Metadata_and_Captions.md\` |`).join('\n')}

---

## Production Standard:
- **Format**: 9:16 Vertical (1080x1920) @ 30 FPS
- **Audio Profile**: Male, Natural Indian English, calm, intelligent, authoritative, documentary style (-14 LUFS)
- **Palette**: Obsidian (\`#03191d\`), Electric Cyan (\`#27e6f0\`), Pale Gold (\`#e9c77d\`), Crisp White (\`#ffffff\`)
- **Brand**: NIKHILs TECH Studio — *Learn. Practice. Simulate. Grow.*
`;
fs.writeFileSync(path.join(STAGING_DIR, '00_7_DAY_SHORTS_CURRICULUM_INDEX.md'), indexContent, 'utf-8');

console.log('Local staging packages generated successfully!');
