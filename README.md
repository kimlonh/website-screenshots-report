# Website Screenshots: Desktop + Mobile, with PDF Report

Give it a list of web pages. It captures each one on desktop, tablet or mobile, and can put all the images in one PDF that you can send to a client.

## What you get

- One image per page and device, as JPEG or PNG
- One `REPORT.pdf` with the first 100 screenshots, each labelled with its address, device and time
- One dataset row per screenshot, with the page title, final address, image size and link
- One row with the reason for each page that failed

## Input example

```json
{ "urls": ["https://example.com"], "devices": ["desktop", "mobile"], "fullPage": true, "createPdfReport": true }
```

## Limits

- It captures public pages only. It does not log in, solve CAPTCHAs or get around blocks.
- Very long pages are cut at 16,000 image pixels. The row then says `truncated: true`.
- Each screenshot has a time limit of 30 seconds. Very heavy pages may give a shorter image, or a row with the reason it failed.
- Cookie banners are hidden for common banner tools only. Nothing is clicked.
- Text in the PDF labels is written without accents. The screenshots themselves are not changed.

Capture only pages that you are allowed to copy.
