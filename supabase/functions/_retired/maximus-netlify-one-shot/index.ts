const SITE_ID = "e4f16f87-663d-4965-8de8-00f6840f1aa7";
const SOURCE_URL = "https://raw.githubusercontent.com/Speedcup212/maximus-scpi/netlify-source-package/source.zip";

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  try {
    const { proxyUrl } = await req.json();
    if (typeof proxyUrl !== "string" || !proxyUrl.startsWith("https://netlify-mcp.netlify.app/proxy/")) {
      return Response.json({ error: "invalid proxyUrl" }, { status: 400 });
    }

    const source = await fetch(SOURCE_URL, { redirect: "follow" });
    if (!source.ok || !source.body) {
      return Response.json({ error: `source download failed: ${source.status}` }, { status: 502 });
    }

    const headers = new Headers({
      "user-agent": "netlify-mcp",
      "content-type": "application/zip",
    });
    const contentLength = source.headers.get("content-length");
    if (contentLength) headers.set("content-length", contentLength);

    const netlify = await fetch(`${proxyUrl}/api/v1/sites/${SITE_ID}/builds?clear_cache=false&title=Maximus%20SCPI%20PASS%20publication`, {
      method: "POST",
      headers,
      body: source.body,
    });

    const text = await netlify.text();
    if (!netlify.ok) {
      return Response.json({ error: `Netlify build creation failed: ${netlify.status}`, detail: text.slice(0, 1500) }, { status: 502 });
    }

    const payload = JSON.parse(text);
    return Response.json({
      ok: true,
      buildId: payload?.id ?? null,
      deployId: payload?.deploy_id ?? null,
      source: "netlify-source-package/source.zip",
    });
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 500 });
  }
});
