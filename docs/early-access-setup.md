# Cobble early access: getting set up

You need a Mac or a Windows computer, Chrome or Edge, and a paid Claude plan (Pro or Max). It takes about 15 minutes
the first time.

## 1. Open Cobble and sign in

Open the link you were sent, in **Chrome** or **Edge**. Safari won't work: it blocks the page from reaching your
computer.

A Cloudflare page asks for your email. Type it in and you get a code by email. Type the code in and Cobble opens.

![The setup screen](early-access/setup.png)

## 2. Install Claude Code and sign in to it

Cobble's agent is your own Claude Code, running on your computer. Cobble never asks for your Claude login.

- **Mac:** open Terminal (press ⌘ Space, type Terminal) and paste
  `curl -fsSL https://claude.ai/install.sh | bash`
- **Windows:** open PowerShell (Start menu, type PowerShell) and paste `irm https://claude.ai/install.ps1 | iex`

Then type `claude` and press Enter. Sign in in the browser window it opens, then type `/exit`. The official guide is
<https://code.claude.com/docs/en/setup>.

You also need **Node.js 22 or newer**. Get the LTS installer from <https://nodejs.org/en/download> and click through
it.

## 3. Download the bridge and run one command

The bridge is one file that lets the Cobble page talk to Claude Code on your computer.

1. On the setup screen, click **Download cobble-bridge.mjs**. It goes to your Downloads folder.
2. Under **Run one command**, pick **Mac or Linux** or **Windows**, click **Copy**, paste it into Terminal or
   PowerShell, and press Enter.
3. It says *Cobble's bridge is running*. Leave that window open while you use Cobble.
4. Back in Chrome, click **Connect**. Chrome asks to let the site talk to devices on your computer: click **Allow**.

Every step turns green. If you clicked Block by mistake:
1. Click the icon at the left of the address bar.
2. Open **Site settings** and set **Local network access** to **Allow**.
3. Reload the page.

![The command and Connect](early-access/command.png)

Next time, close the old Terminal or PowerShell window. Then run the command the setup screen shows. It changes each
time you open Cobble in a new tab.

## 4. Try the sample, then your own clips

1. **Sample first:** on Home, click **Open the sample shoot** and look around the editor.
2. **Your own video, with a plan:**
   1. On Home, click **New video** and drop your clips in.
   2. Paste your script under **Paste it**, one line per shot.
   3. Click **Continue**, check the plan view, then click **Make the cut**.
   4. Answer its question, if it asks one, then open the cut.
   5. Click **Check against plan** to see what differs from your script.
   6. In the agent panel, you can also ask "What doesn't match my plan?"

![The plan view](early-access/plan.png)

The first video downloads the speech model once (up to 1.6 GB). Your footage never leaves your computer.

## 5. What to send us

- what broke, with a screenshot if you can;
- where you got stuck or weren't sure what to do;
- how long your first video took, from opening the link to an exported cut.
