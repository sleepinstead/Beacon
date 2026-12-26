# Beacon

Beacon is a local network monitor for macOS and Ubuntu. It shows what is happening on your computer’s network right in your browser, so you do not have to dig through raw terminal output. You can watch real traffic on your machine or try a built-in demo offline.

Everything stays local. Beacon logs basic details like IP addresses, protocols, destination ports, and packet sizes, and never saves packet contents.

![Beacon overview dashboard showing live traffic, recent packets, and alerts](images/main.png)

## Main features

- **Live overview:** Track traffic in real time, scroll through recent packets, and watch alerts appear as they happen. Dots above the traffic chart mark alerts; click one to open it.
- **Activity alerts:** Flags possible port scans, repeated SYN activity, traffic spikes, repeated ping requests, and SSH brute force attempts.
- **Risk scores:** Gives every alert a severity and a 0–100 score based on the rule’s baseline, how far activity passed the threshold, and other rules triggered by the same IP within a minute.
- **Alert search:** Search every stored alert by IP or detection, and sort by risk, severity, source, or time.
- **Trusted addresses:** Stop known devices from raising alerts, from any alert or under **Settings → Detection**. Their traffic is still recorded.
- **History and exports:** Saves finished sessions locally. Delete one session or clear them all. Open any report in **History** to download a CSV or save a PDF.
- **Settings:** Adjust alert thresholds, demo pace, risk score baselines, and how long sessions are kept.

## Getting started

You need Node.js 22.13 or later, npm, Bash, and awk. On Ubuntu, install the required tools first:

```sh
sudo apt install bash mawk iproute2 tcpdump
```

From the project folder, run:

```sh
npm run dev
```

Open the link printed in your terminal, usually [localhost:4173/monitor](http://127.0.0.1:4173/monitor), and keep the terminal running. If port `4174` is busy, use another backend port:

```sh
BEACON_PORT=4180 npm run dev
```

## Trying the demo

On **Monitor**, select **Demo** and click **Start monitoring**. Beacon generates sample traffic, scans, and fake failed SSH logins offline, without making real network requests. At the default pace, wait about 40 seconds for alerts to appear, then click any alert to see the details.

![Alert detail view showing an SSH brute force detection with risk score and observed count](images/alertview.png)

## Capturing live traffic

On **Monitor**, select **Live capture** and click **Start monitoring**. Open a second terminal tab in the project folder and run:

```sh
bash scripts/capture.sh
```

Enter your password if asked. Beacon uses your default interface; to pick another, check `tcpdump -D` and pass its name, like `bash scripts/capture.sh en0`. Click **Stop monitoring** when done.

Live sessions also watch local SSH logs (Ubuntu’s system journal or macOS’s unified log) and raise a High alert after five failed logins from one IP within 60 seconds, when logs are readable and include the source IP.

## Reviewing sessions

Use **Alerts** to filter detections by severity and inspect what triggered each one.

![Alerts page showing detection counts over time and a table of flagged events](images/alerts.png)

Open **History** after a session ends to browse past sessions, open a saved session’s traffic view, or generate a report to export as CSV or PDF.

![History page listing past simulated and live monitoring sessions](images/history.png)

![Saved session view with traffic chart, alerts, and an Open report button](images/report.png)

---

**Beacon** v1.0.0 · Local network monitor for macOS and Ubuntu

Built with Node.js, React, and SQLite. Everything runs on your machine—individual packets stay in memory only during an active session, and saved sessions stay in your local database. You can also read the privacy, terms, and data-handling notes inside the app under **Settings**.

[GitHub](https://github.com/sleepinstead/Beacon) · [Report an issue](https://github.com/sleepinstead/Beacon/issues) · By [@sleepinstead](https://github.com/sleepinstead)
