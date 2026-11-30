import https from "node:https";
import { resolveSafePublicHttpsUrl } from "./research-reports-routes";

export const ANNUAL_REPORT_MAX_BYTES = 20 * 1024 * 1024;

/** Resolve and pin the public IP on every redirect, not just before fetch(). */
export async function fetchAnnualReportSource(rawUrl: string, maxBytes = ANNUAL_REPORT_MAX_BYTES): Promise<{ url: string; body: Buffer; contentType: string }> {
  const deadline = Date.now() + 25_000;
  let current = rawUrl;
  for (let hop = 0; hop < 4; hop++) {
    const target = await resolveSafePublicHttpsUrl(current);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Report download timed out. Upload the PDF instead.");
    const result = await new Promise<{ status: number; location?: string; body: Buffer; contentType: string }>((resolve, reject) => {
      const address = target.addresses[0];
      const request = https.request(target.url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
          Accept: "application/pdf,text/html;q=0.9,*/*;q=0.1",
        },
        lookup: ((_host: string, options: any, callback: any) => options?.all
          ? callback(null, [address])
          : callback(null, address.address, address.family)) as any,
      }, response => {
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({ status, location: response.headers.location, body: Buffer.alloc(0), contentType: "" });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            request.destroy(new Error(`Report exceeds the ${Math.round(maxBytes / 1024 / 1024)} MB download limit. Upload a smaller PDF.`));
          } else chunks.push(chunk);
        });
        response.on("end", () => resolve({
          status, body: Buffer.concat(chunks), contentType: String(response.headers["content-type"] || ""),
        }));
      });
      const timer = setTimeout(() => request.destroy(new Error("Report download timed out. Upload the PDF instead.")), remaining);
      request.on("close", () => clearTimeout(timer));
      request.on("error", reject);
      request.end();
    });
    if (result.status >= 300 && result.status < 400 && result.location) {
      current = new URL(result.location, target.url).toString();
      continue;
    }
    if (result.status !== 200) throw new Error(`The publisher returned HTTP ${result.status}. Open the source and upload its PDF instead.`);
    return { url: target.url.toString(), body: result.body, contentType: result.contentType };
  }
  throw new Error("The report redirected too many times. Upload the PDF instead.");
}

function text(value: string) {
  return value.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

export function annualPdfLinks(html: string, base: string) {
  const links: Array<{ title: string; url: string; domain: string }> = [];
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const url = new URL(match[1].replace(/&amp;/g, "&"), base);
      const title = text(match[2]);
      if (url.protocol !== "https:" || !/\.pdf(?:$|[?#])/i.test(url.href)) continue;
      if (!/annual|integrated|10[\s-]?k|20[\s-]?f/i.test(`${title} ${url.pathname}`)) continue;
      if (!links.some(link => link.url === url.href)) links.push({ title: title || "Annual report PDF", url: url.href, domain: url.hostname });
    } catch { /* Ignore malformed links, not other usable candidates. */ }
  }
  return links.slice(0, 12);
}

export function annualReportsProfileLinks(html: string, base: string) {
  const links = annualPdfLinks(html, base);
  // AnnualReports.com publishes its most recent PDF through a redirect route.
  // Do not confuse its adjacent HTML 10-K or partner sustainability report.
  for (const match of html.matchAll(/<a\b([^>]*href=["'](\/Click\/\d+)["'][^>]*)>([\s\S]*?)<\/a>/gi)) {
    if (!/btn_download|Annual Report[^'"]*PDF/i.test(match[1])) continue;
    const url = new URL(match[2], base);
    const title = match[1].match(/([\w .&,-]+ \d{4} Annual Report[^'"]*)/i)?.[1] || "Most recent annual report PDF";
    links.unshift({ title, url: url.href, domain: url.hostname });
  }
  return links.slice(0, 10);
}

export function annualReportCompanyProfiles(html: string, companyName: string) {
  const normalize = (value: string) => value.toLowerCase()
    .replace(/\b(limited|ltd|inc|incorporated|corporation|corp|plc|class [abc])\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
  const name = normalize(companyName);
  const tokens = name.split(" ").filter(Boolean);
  return [...html.matchAll(/<a\b[^>]*href=["'](\/Company\/[^"'?#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(match => ({ url: new URL(match[1], "https://www.annualreports.com").href, title: text(match[2]) }))
    .map(profile => {
      const profileName = normalize(profile.title);
      return { ...profile, score: profileName === name ? 100 : tokens.filter(token => profileName.split(" ").includes(token)).length };
    })
    .filter(profile => profile.score > 0)
    .sort((a, b) => b.score - a.score)
    .filter((profile, _index, all) => profile.score === all[0].score)
    .filter((profile, index, all) => all.findIndex(item => item.url === profile.url) === index)
    .slice(0, 2);
}

export function annualSearchResults(html: string) {
  const links: Array<{ title: string; url: string; domain: string }> = [];
  const pattern = /<div[^>]*class=["'][^"']*compTitle[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/gi;
  for (const match of html.matchAll(pattern)) {
    try {
      let url = new URL(match[1].replace(/&amp;/g, "&"), "https://search.yahoo.com");
      if (url.hostname === "r.search.yahoo.com") {
        const destination = url.pathname.match(/\/RU=([^/]+)\/RK=/)?.[1];
        if (!destination) continue;
        url = new URL(decodeURIComponent(destination));
      }
      const title = text(match[2]);
      if (url.protocol !== "https:" || /(^|\.)yahoo\.com$/i.test(url.hostname) || !/annual|integrated report|10[\s-]?k|20[\s-]?f/i.test(title)) continue;
      if (!links.some(link => link.url === url.href)) links.push({ title, url: url.href, domain: url.hostname });
    } catch { /* Search headings are suggestions, not trusted identities. */ }
  }
  return links.slice(0, 8);
}

export async function discoverAnnualReports(companyName: string, ticker: string | null, isIndian = false) {
  // Use actual report directories first. General search engines can block
  // server requests even when ordinary company/report sites remain available.
  if (ticker && (isIndian || /\.(NS|BO)$/i.test(ticker))) {
    try {
      const symbol = ticker.replace(/\.(NS|BO)$/i, "");
      const page = await fetchAnnualReportSource(`https://www.screener.in/company/${encodeURIComponent(symbol)}/`, 2 * 1024 * 1024);
      const html = page.body.toString("utf8");
      const section = html.match(/<div[^>]*class=["'][^"']*annual-reports[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1];
      const reports = section ? annualPdfLinks(section, page.url) : [];
      if (reports.length) return reports;
    } catch { /* A directory failure must leave the other sources usable. */ }
  }
  try {
    const directory = await fetchAnnualReportSource(`https://www.annualreports.com/Companies?search=${encodeURIComponent(companyName)}`, 2 * 1024 * 1024);
    const profiles = annualReportCompanyProfiles(directory.body.toString("utf8"), companyName);
    const reports = (await Promise.all(profiles.map(async profile => {
      try {
        const page = await fetchAnnualReportSource(profile.url, 2 * 1024 * 1024);
        return annualReportsProfileLinks(page.body.toString("utf8"), page.url);
      } catch { return []; }
    }))).flat();
    if (reports.length) return reports.filter((report, index) => reports.findIndex(item => item.url === report.url) === index).slice(0, 12);
  } catch { /* Offer search, link and upload rather than blocking the workflow. */ }
  const query = `"${companyName}" ${ticker?.replace(/\.(NS|BO)$/i, "") || ""} annual report PDF`;
  const search = await fetchAnnualReportSource(`https://search.yahoo.com/search?p=${encodeURIComponent(query)}`, 2 * 1024 * 1024);
  const candidates = annualSearchResults(search.body.toString("utf8"));
  // A company/IR landing page is useful too: surface its actual annual PDF links.
  const landingPages = candidates.filter(c => !/\.pdf(?:$|[?#])/i.test(c.url)).slice(0, 3);
  const expanded = await Promise.all(landingPages.map(async candidate => {
    try {
      const page = await fetchAnnualReportSource(candidate.url, 2 * 1024 * 1024);
      return /html/i.test(page.contentType) ? annualPdfLinks(page.body.toString("utf8"), page.url) : [];
    } catch { return []; }
  }));
  const all = [...expanded.flat(), ...candidates];
  return all.filter((candidate, index) => all.findIndex(c => c.url === candidate.url) === index).slice(0, 12);
}
