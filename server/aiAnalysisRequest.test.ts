import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  parseAiAnalysisRequest,
  sanitizeTranscriptDate,
  loadTranscript,
} from "./ai-analysis-request";
import { validateExchangeUrl } from "./exchange-pdf";

describe("parseAiAnalysisRequest", () => {
  test("rejects short notes with no transcript", () => {
    const r = parseAiAnalysisRequest({ notes: "too short" });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.match(r.error, /research notes|transcript/i);
    }
  });

  test("accepts transcript-only submission (notes < 20 chars) when transcriptUrl present", () => {
    const r = parseAiAnalysisRequest({
      notes: "",
      transcriptUrl: "https://www.bseindia.com/xml-data/corpfiling/AttachLive/abc.pdf",
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.notes, "");
      assert.ok(r.transcriptUrl.length > 0);
    }
  });

  test("accepts short whitespace-padded notes alongside a transcript", () => {
    const r = parseAiAnalysisRequest({
      notes: "   ok   ",
      transcriptUrl: "https://www.nseindia.com/some/transcript.pdf",
    });
    assert.equal(r.ok, true);
  });

  test("still enforces max notes length even with a transcript", () => {
    const r = parseAiAnalysisRequest({
      notes: "x".repeat(30001),
      transcriptUrl: "https://www.bseindia.com/t.pdf",
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 400);
  });

  test("accepts sufficiently long notes without a transcript", () => {
    const r = parseAiAnalysisRequest({ notes: "these are my detailed research notes on the company" });
    assert.equal(r.ok, true);
  });

  test("non-string notes/transcriptUrl are treated as absent", () => {
    const r = parseAiAnalysisRequest({ notes: 12345, transcriptUrl: { evil: true } });
    assert.equal(r.ok, false);
  });
});

describe("transcriptDate sanitization", () => {
  test("strips HTML/script characters", () => {
    assert.equal(sanitizeTranscriptDate('<script>alert("x")</script>Q1 FY26'), "scriptalertx/scriptQ1 FY26");
  });

  test("preserves common date punctuation", () => {
    assert.equal(sanitizeTranscriptDate(" Jan 30, 2026 / Q3 FY'26 "), "Jan 30, 2026 / Q3 FY'26");
  });

  test("caps length at 40 chars", () => {
    const out = sanitizeTranscriptDate("a".repeat(100));
    assert.equal(out, "a".repeat(40));
  });

  test("non-string input returns null", () => {
    assert.equal(sanitizeTranscriptDate(undefined), null);
    assert.equal(sanitizeTranscriptDate(12345), null);
    assert.equal(sanitizeTranscriptDate({}), null);
  });

  test("parseAiAnalysisRequest carries sanitized date through", () => {
    const r = parseAiAnalysisRequest({
      notes: "",
      transcriptUrl: "https://www.bseindia.com/t.pdf",
      transcriptDate: "Q1; DROP TABLE--<b>2026</b>",
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.transcriptDate, "Q1 DROP TABLE--b2026/b");
  });
});

describe("exchange URL allowlist", () => {
  test("allows https BSE/NSE hosts", () => {
    assert.ok(validateExchangeUrl("https://www.bseindia.com/xml-data/x.pdf"));
    assert.ok(validateExchangeUrl("https://nseindia.com/x.pdf"));
  });

  test("rejects non-allowlisted hosts, http, and garbage", () => {
    assert.equal(validateExchangeUrl("https://evil.com/x.pdf"), null);
    assert.equal(validateExchangeUrl("https://bseindia.com.evil.com/x.pdf"), null);
    assert.equal(validateExchangeUrl("http://www.bseindia.com/x.pdf"), null);
    assert.equal(validateExchangeUrl("not a url"), null);
    assert.equal(validateExchangeUrl("file:///etc/passwd"), null);
  });
});

describe("loadTranscript", () => {
  test("rejects a non-allowlisted URL with a 422 and a clear message (no network needed)", async () => {
    // Uses the real fetchExchangePdf: allowlist validation throws before any fetch.
    const r = await loadTranscript("https://evil.example.com/t.pdf", null);
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 422);
      assert.match(r.error, /URL not allowed/);
      assert.match(r.error, /paste the key takeaways/i);
    }
  });

  test("returns 422 with a clear message when the PDF has no extractable text", async () => {
    const r = await loadTranscript("https://www.bseindia.com/t.pdf", "Q1 FY26", {
      fetchPdf: async () => Buffer.from("%PDF-fake"),
      extractText: async () => "   \n\t  ",
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 422);
      assert.match(r.error, /no extractable text/i);
    }
  });

  test("returns 422 when download fails", async () => {
    const r = await loadTranscript("https://www.bseindia.com/t.pdf", null, {
      fetchPdf: async () => {
        throw Object.assign(new Error("Failed to fetch PDF"), { code: "FETCH_FAILED" });
      },
      extractText: async () => "unused",
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 422);
      assert.match(r.error, /Failed to fetch PDF/);
    }
  });

  test("success carries transcript text and the sanitized date", async () => {
    const r = await loadTranscript("https://www.bseindia.com/t.pdf", "Jan 30, 2026", {
      fetchPdf: async () => Buffer.from("%PDF-fake"),
      extractText: async () => "  Management discussed growth.  ",
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.transcript.text, "Management discussed growth.");
      assert.equal(r.transcript.date, "Jan 30, 2026");
    }
  });
});
