const { createServer } = require("node:http");

const baseUrl = `http://11.254.${process.env.E2E_INSTANCE || 0}.2:3000`;

createServer((request, response) => {
  const url = new URL(request.url, baseUrl);
  if (url.pathname === "/feed.xml") {
    const articleUrl =
      url.searchParams.get("case") === "private"
        ? "http://private-content-fixture:3000/secret"
        : `${baseUrl}/${url.searchParams.get("case") === "redirect" ? "redirect" : "article"}`;
    response.writeHead(200, { "content-type": "application/rss+xml" });
    response.end(`<?xml version="1.0"?><rss version="2.0"><channel>
      <title>External content test feed</title><link>${baseUrl}</link><description>Test feed</description>
      <item><guid>external-content-item</guid><title>External content article</title><link>${articleUrl}</link></item>
    </channel></rss>`);
  } else if (url.pathname === "/redirect") {
    response.writeHead(302, {
      location: "http://private-content-fixture:3000/secret",
    });
    response.end();
  } else if (url.pathname === "/secret") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      "<html><body><p class='article-content'>Private fixture secret</p></body></html>",
    );
  } else {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      "<html><body><p class='article-content'>External content fixture value</p></body></html>",
    );
  }
}).listen(3000, "0.0.0.0");
