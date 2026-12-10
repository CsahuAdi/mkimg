import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docxText, readDocument, sniffDocument } from "../src/brief/documents";
import { parseBrief } from "../src/brief/parser";
import { exportScene, launchBrowser } from "../src/export/export";
import { loadMenu } from "../src/fixtures/load";
import { ScriptedModel } from "../src/llm/model";
import { planScene } from "../src/plan/planner";
import { getStyle } from "../src/styles";
import { dish, draft } from "./briefs";

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const pdfOf = async (html: string) => {
  const page = await browser.newPage();
  await page.setContent(html);
  const pdf = await page.pdf({ format: "A4" });
  await page.close();
  return new Uint8Array(pdf);
};

/** A minimal .docx: only the part the reader looks at. */
const docx = (body: string) =>
  zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
  });
const p = (...runs: string[]) => `<w:p><w:pPr><w:jc w:val="left"/></w:pPr>${runs.map((r) => (r === "\t" ? "<w:r><w:tab/></w:r>" : `<w:r><w:t xml:space="preserve">${r}</w:t></w:r>`)).join("")}</w:p>`;
const row = (...cells: string[]) => `<w:tr>${cells.map((c) => `<w:tc><w:tcPr/>${p(c)}</w:tc>`).join("")}</w:tr>`;

describe("reading what the owner has", () => {
  it("knows files by their bytes", async () => {
    expect(sniffDocument(await pdfOf("<p>x</p>"))).toBe("pdf");
    expect(sniffDocument(docx(p("x")))).toBe("docx");
    expect(sniffDocument(strToU8("Dal,180\nRoti,30"), "menu.csv")).toBe("text");
    expect(sniffDocument(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), "menu.doc")).toBeUndefined();
    expect(sniffDocument(zipSync({ "a.txt": strToU8("hi") }))).toBeUndefined();
  });

  it("reads a Word file: paragraphs, tabs and table rows, each dish on the line with its price", async () => {
    const file = docx(
      p("Corner Kettle &amp; Co") +
        p("Breakfast") +
        p("Masala omelette", "\t", "140") +
        `<w:tbl>${row("Poha", "90")}${row("Filter coffee", "60 / 80")}</w:tbl>` +
        p("Open 7 to 11"),
    );
    expect(docxText(file)).toContain("Masala omelette\t140");
    const read = await readDocument(file, "menu.docx");
    expect(read).toMatchObject({ via: "docx", type: "docx" });
    expect(read.text.split("\n")).toEqual(["Corner Kettle & Co", "Breakfast", "Masala omelette\t140", "Poha\t90", "Filter coffee\t60 / 80", "Open 7 to 11"]);
  });

  it("reads a PDF in reading order: columns one after the other, prices on their dish's line", async () => {
    const pdf = await pdfOf(`<style>body{font:14px serif;margin:40px}.cols{display:flex;gap:60px}.col{flex:1}.row{display:flex;justify-content:space-between}</style>
      <h1>Spice Route Kitchen</h1>
      <div class="cols"><div class="col"><h3>Starters</h3><div class="row"><span>Samosa chaat</span><span>180</span></div><div class="row"><span>Paneer tikka</span><span>260</span></div></div>
      <div class="col"><h3>Mains</h3><div class="row"><span>Butter chicken</span><span>420</span></div><div class="row"><span>Dal makhani</span><span>280</span></div></div></div>
      <p style="text-align:center">Prices in ₹, exclusive of GST</p>`);
    const read = await readDocument(pdf, "menu.pdf");
    expect(read).toMatchObject({ via: "pdf-text", pages: 1 });
    expect(read.text.split("\n")).toEqual(["Spice Route Kitchen", "Starters", "Samosa chaat\t180", "Paneer tikka\t260", "Mains", "Butter chicken\t420", "Dal makhani\t280", "Prices in ₹, exclusive of GST"]);
  }, 60_000);

  it("reads back a designed menu: every dish with its price, on one line", async () => {
    const menu = await loadMenu(join(import.meta.dirname, "..", "fixtures", "spice-route", "menu.json"));
    const scene = (await planScene({ browser, brief: { menu, formats: ["a4"], style: "editorial-warm", styleFromOwner: true, tone: [], questions: [], assumptions: [] }, format: "a4" })).scene!;
    const { files } = await exportScene(browser, { menu, scene, style: getStyle("editorial-warm") }, { outDir: tmpdir(), basename: "read-back", formats: ["pdf"] });
    const { text } = await readDocument(new Uint8Array(await readFile(files.pdf!)), "menu.pdf");
    const lines = text.split("\n");
    for (const item of Object.values(menu.items)) {
      const line = lines.find((l) => l.includes(item.name));
      expect(line, item.name).toBeDefined();
      for (const price of item.prices) expect(line, item.name).toContain(String(price.amount));
    }
  }, 60_000);

  it("sends a scanned PDF to the model, and says so", async () => {
    // A page that is only a picture: render text to a PNG, then put the PNG in a PDF.
    const page = await browser.newPage({ viewport: { width: 600, height: 300 } });
    await page.setContent("<p style='font:28px serif;margin:40px'>Dal makhani 280</p>");
    const png = (await page.screenshot()).toString("base64");
    await page.close();
    const scan = await pdfOf(`<img src="data:image/png;base64,${png}" style="width:100%">`);
    const model = new ScriptedModel({ read: [{ content: "text", text: "Dal makhani 280" }] });
    const read = await readDocument(scan, "scan.pdf", { model });
    expect(read).toMatchObject({ via: "model", text: "Dal makhani 280", type: "pdf" });
    expect(read.notes.join(" ")).toMatch(/check every price/);
    expect(model.requests[0]!.images![0]!.mediaType).toBe("application/pdf");
    await expect(readDocument(scan, "scan.pdf")).rejects.toThrow(/scan/);
  }, 60_000);

  it("reads a photo of a menu with the model, and keeps a photo of food out of the text", async () => {
    const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
    const photo = new Uint8Array(await page.screenshot({ type: "jpeg" }));
    await page.close();
    const model = new ScriptedModel({ read: [{ content: "text", text: "Chai 20\nSamosa 15  " }, { content: "photo", text: "" }] });
    const menu = await readDocument(photo, "IMG_2041.jpg", { model });
    expect(menu).toMatchObject({ type: "image", via: "model", text: "Chai 20\nSamosa 15" });
    expect(model.requests[0]).toMatchObject({ task: "read" });
    const food = await readDocument(photo, "thali.jpg", { model });
    expect(food).toMatchObject({ photo: true, text: "" });
    await expect(readDocument(photo, "IMG_2041.jpg")).rejects.toThrow(/Gemini key/);
  }, 60_000);

  it("refuses what it cannot read, with what to do instead", async () => {
    await expect(readDocument(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), "menu.doc")).rejects.toThrow(/\.docx or PDF/);
    await expect(readDocument(zipSync({ "xl/workbook.xml": strToU8("<x/>") }), "menu.xlsx")).rejects.toThrow(/CSV/);
  });

  it("feeds a brief whose guards check against what was read", async () => {
    const read = await readDocument(docx(p("Chai", "\t", "20") + p("Samosa", "\t", "15")), "menu.docx");
    // The model invents a price that is not in the file: the guards catch it.
    const menu = (chai: number) =>
      draft({ businessName: null, notes: [], tone: [], formats: [], style: null, sections: [{ name: "Menu", items: [dish("Chai", [{ label: null, amount: chai }]), dish("Samosa", [{ label: null, amount: 15 }])] }] });
    const model = new ScriptedModel({ brief: [menu(25), menu(20)] });
    const result = await parseBrief(model, read.text);
    expect(result.attempts[0]!.errors.join(" ")).toMatch(/25/);
    expect(result.brief?.menu.items.chai?.prices[0]?.amount).toBe(20);
  });
});
