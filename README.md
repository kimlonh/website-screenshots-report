Website Screenshots takes full-page screenshots of a list of web pages, or of a whole website, on desktop, tablet and mobile. It puts them in one PDF report that you can send to a client. You do not need to write code.

![Sample PDF report: a cover with the list of pages, then desktop and mobile screenshots](https://raw.githubusercontent.com/kimlonh/website-screenshots-report/main/docs/sample-report.jpg)

[Open the sample PDF](https://github.com/kimlonh/website-screenshots-report/blob/main/docs/sample-report.pdf)

## What can Website Screenshots do?

- **Whole-site screenshots.** Give it one address. It finds the other pages through the links on that page and the sitemap.
- **Desktop, tablet and mobile screenshots** of every page in one run.
- **One PDF report** with your title on the cover, a list of the pages, and one labelled screenshot per page after that.
- **Clean images.** Common cookie banners are hidden, and you can hide other things, such as a chat button.
- **Images that load late are included**, because the page is scrolled before the capture.
- **You pay only for screenshots that work.** A page that fails gives a row with the reason, and no charge.

## Who is it for?

- Web agencies and freelancers who show a client how a site looks before or after a redesign
- Site owners who want a dated record of their pages
- Testers who check how pages look on a phone

## How to take website screenshots

1. Paste one or more addresses in **Web pages**.
2. To capture more of a site, turn on **Whole site** and set **Max pages per site**.
3. Pick the **Devices**.
4. To get a cover page, write a client or project name in **PDF report title**.
5. Click **Start**. Then open the **Output** tab for the screenshots and the PDF report.

To repeat it every week or month, save it as a task and add a schedule in Apify.

## How much do website screenshots cost?

Each screenshot costs $0.005, so 1,000 screenshots cost $5. There is also a start fee of $0.00005 per run. One page on two devices is two screenshots.

| Job | Screenshots | Price |
| --- | --- | --- |
| 1 page, desktop and mobile | 2 | $0.01 |
| 10 pages, desktop and mobile | 20 | $0.10 |
| 100 pages, desktop only | 100 | $0.50 |

You can set a maximum cost for a run. The run then stops when it reaches that amount.

## Input example

```json
{
  "urls": ["https://example.com"],
  "wholeSite": true,
  "maxPagesPerSite": 10,
  "devices": ["desktop", "mobile"],
  "reportTitle": "Example Ltd: website review",
  "hideSelectors": ["#chat-widget"]
}
```

Only `urls` is required.

## Output example

Each screenshot is one dataset row. You can download the rows as JSON, CSV or Excel, or read them through the Apify API.

```json
{
  "url": "https://example.com/",
  "device": "mobile",
  "ok": true,
  "title": "Example Domain",
  "statusCode": 200,
  "width": 780,
  "height": 1688,
  "truncated": false,
  "format": "jpeg",
  "screenshotUrl": "https://api.apify.com/v2/key-value-stores/.../records/0002-example.com-mobile.jpg"
}
```

The PDF is saved in the key-value store as `REPORT.pdf`.

## Limits

- It captures public pages only. It does not log in, solve CAPTCHAs or get around blocks.
- Very long pages are cut at 16,000 image pixels. The row then says `truncated: true`.
- Each screenshot has a time limit of 30 seconds. Very heavy pages may give a shorter image, or a row with the reason it failed.
- The PDF holds the first 100 screenshots of a run. All screenshots are in the dataset.
- **Whole site** takes up to 200 pages per site, and skips pages that `robots.txt` closes to all robots.
- Cookie banners are hidden for common banner tools only. Nothing is clicked.
- Titles and labels in the PDF support Western European letters. Other accents are dropped, and other scripts show as `?`. The screenshots themselves are not changed.

## FAQ

### Can I take a screenshot of a whole website?

Yes. Turn on **Whole site**. Pages linked from the address you gave come first. If there is room left, pages from the sitemap follow, shortest addresses first. Login, cart and search pages come last.

### Can I choose which pages are captured?

Yes. Leave **Whole site** off and paste the addresses you want.

### A page is missing or failed. What can I do?

Look at the `error` field in its row. If the page needs more time to appear, raise **Extra wait**. If it still fails, open an issue in the **Issues** tab with the address.

### Is it legal to take screenshots of websites?

It opens public pages, as a browser does. You are responsible for how you use the images, so capture only pages that you are allowed to copy.
