# Product plan: an editable AI design engine for menus, posters and promos

Dec 5, 2026 · @chiranjan

## Summary

We will build an AI design engine that composes menus, posters and promos from real assets in HTML/CSS, so the output looks designed, not generated, and stays fully editable. The first market is restaurant menus.

**The problem.** AI design today fails in two ways. Image generators paint pixels, producing garbled text, uncanny food and a glossy sameness people now recognise as AI slop. LLMs writing HTML fall back on generic defaults: purple gradients, rounded cards, emoji bullets, everything centred. Neither output can be edited properly. Template tools are editable but leave the design work to the user.

**The idea.** The AI acts as an art director, not a painter. It reads what the user wants, picks a curated style, plans a layout on a grid, sources real photos and fonts, and writes a structured *scene*. Plain code turns the scene into HTML/CSS, measures the result, and fixes problems before the user sees it. Every element stays editable because the design is data.

**The wedge.** Restaurant menus are structured data (items, prices, categories, dietary tags) shown as design. Prices change often, the same content is needed in many formats (print menu, table tent, social post, QR web menu), and generic tools handle updates badly. Target users: independent restaurants, cafés and cloud kitchens. Posters and promos for the same customers follow from the same brand and asset library.

**Beyond the wedge.** Menus are the first case of a wider target: any text-heavy visual that people now make with AI and get slop, such as price lists, offer and event posters, announcements, stat posters, charts, timelines, how-to steps and carousels. These all share the menu's shape: content the owner already has, where exact words and numbers matter, shown in several formats. The engine is generalised in a fixed order, one tier at a time, each behind a gate (see Scope beyond menus).

## Principles

Eight rules decide every design and engineering trade-off. If a feature breaks one, it needs a strong reason.

1. **No generated pixels for text, faces, or the owner's own dishes and products.** Real photos, real fonts, real vector shapes for everything that says something. Generated backgrounds, textures, patterns and abstract moods are allowed and on by default. So are generated scenes and objects that set the mood without being the owner's (lamps for a Diwali sale, solar panels for an energy chart, spices on a table), approved by the owner on 2026-12-12. Every generated image is stored as generated and credited as generated. None is placed where it would pass as the owner's dish, product, place or people.
2. **The AI writes the scene; code writes the HTML.** The model never emits free-form markup. This keeps output consistent, checkable and editable.
3. **Taste is a constraint, not a prompt.** Designer-built styles, curated font pairings, at most three colours, and a grid on every design. Gradients, drop shadows, emoji and centre-everything layouts are banned by default.
4. **Content first.** Layout comes from how much content there is. A 40-item menu and an 8-item menu get different compositions.
5. **Everything is editable, and every change is a patch.** AI fixes, AI edits and manual edits all modify the same scene the same way. What the user changes by hand is kept; redesigns work around it unless the user asks for a reset.
6. **Verify before showing.** Every render is measured and checked. A generated design is fixed before the user first sees it, so it never shows overflowing text or unreadable contrast. After that, problems in the user's work are flagged for the user to decide, never changed silently.
7. **Licensed assets only.** User uploads, brand kits, licensed stock APIs, openly licensed and public-domain sources, and images the engine generates under principle 1. No scraped web images. Every asset keeps its source, licence and any credit the licence requires.
8. **The design says only what the owner gave.** Names, prices, dates, figures and descriptions come from the user. Descriptions are left out unless the user supplies them or explicitly asks the AI to write them. Every number on the page, including every value in a chart, must trace back to the user's input, or, for public facts the user asks to show but does not give (a chart of a country's solar capacity), to a web page found by search. Such a design credits its sources on the page, and the user sees the links before anything is designed. The user's own facts (their prices, dates and offers) are never searched for.

## Product experience

The product is content first with the canvas at its centre: the menu lives as structured data, and the canvas is where it becomes the final design. It is one responsive app for phone, tablet, laptop and desktop, simple by default with more control on demand.

**Core flow**

1. **Start from the menu, not a blank prompt.** Paste text, upload a photo of the current menu, or import a spreadsheet. The AI turns it into the content table for the user to check. The user can also add dish photos and a logo here, or skip that for later.
2. **Pick a look.** Three style previews, each built with the user's own menu and any photos they added.
3. **Work on the canvas.** Tap or click anything to edit it in place; drag and resize freely, with snapping.
4. **Update from the content panel.** Change a price or add a dish once; every format updates.
5. **Publish.** Print PDF, social images and the live QR menu from one button.

**Two linked views.** The canvas is the home screen because it is the final output. The content panel is the fast lane for updates. Selecting a menu row highlights its element on the canvas, and selecting an element opens its row; an edit in either updates both.

| Device | Canvas | Content | Properties and AI |
| --- | --- | --- | --- |
| Laptop and desktop | Large, in the centre | Collapsible panel on the left | Properties panel on the right when something is selected; AI bar under the canvas |
| Tablet | Full width | Slide-over panel | Properties as a floating sheet |
| Phone | Full screen | Bottom sheet, swiped up | Tap to select; AI bar and tools along the bottom |

**Simple first, power on demand.** New users see styles, their menu and a canvas they can tap and drag. Exact coordinates, grid settings and type sizes live in the properties panel, which appears only when something is selected.

**AI stays in the background.** The AI bar works on the current selection ("make the specials stand out", "fit this on one page") and offers 2 to 3 options rather than one guess. Once the user has the design, checker findings show as gentle notes ("Price cut off on the table tent: fix?"), never as silent changes to their work.

**The product's own look.** Calm and neutral, like a well-made design studio, so the customer's menu is the most colourful thing on screen. No purple gradients, sparkle icons or "Generate" buttons: a product against AI slop should not look like an AI product.

## Scope beyond menus

The engine targets designs where AI image tools fail most visibly: text-heavy layouts in which exact names, prices, dates and figures matter. Image generators garble that text, invent numbers and misalign grids. A scene rendered from the user's own content cannot.

Designs fall into four tiers by how much the engine must change to make them.

| Tier | Designs | What the engine needs |
| --- | --- | --- |
| 1 · Lists and promos | Price lists (salon, spa, gym, clinic, tuition), product price sheets, offer and sale posters, event posters, announcements (opening, holiday hours, hiring), coupons, quote and testimonial cards, table tents and QR stands | A content kind for each, plus new compositions and styles. No new node types. |
| 2 · Infographics | Stat posters, KPI one-pagers, simple charts (bar, line, pie, progress), comparisons, timetables, agendas, timelines, numbered steps and how-tos, checklists, org charts, speaker and lineup cards | New node types (`stat`, `chart`, `steps`, `table`, `timeline`, `people`), each with its own checks. Charts are rendered from data, never drawn. |
| 3 · Multi-page | LinkedIn and Instagram carousels, explainer one- and two-pagers, brochures, trifold leaflets, designed reports | Content that flows across pages, and a page-sequence scene |
| 4 · Adjacent markets | Invitations, certificates, worksheets and flashcards, résumés, business cards, labels and stickers | The same engine, but each is a market of its own. Not planned yet. |

**Order of work**

1. **Generalise the content document.** The menu document becomes one *kind* of content document. List content (sections of items with prices) stays as it is. Every other kind adds typed *blocks* (headline, offer, date and time, place, call to action). Most new designs then need new compositions and styles, not new code paths.
2. **Tier 1 for the same small-business customers.** Price lists, offer posters, event posters and announcements reuse almost everything menus built: the brief parser, planner, fitter, checks and editor.
3. **Stats, charts and steps.** These three unlock most infographics, and they are where exact, code-rendered output beats AI images most clearly: a chart drawn from the data cannot misstate a number, and the checker can verify every figure.
4. **Carousels and multi-page.** This is the largest volume of slop online, but it needs content that flows across pages and a looser style system.

5. **Infographics and a staged build** (proposed on 2026-12-12, after an A3 infographic brief came out as a stack of section names over two stats). The brief had six sections, each with a heading, a figure and a visual, plus a size and colours. The engine kept the words but lost the structure. It also had no donut chart, no A3, no illustrations, and no photo slot on a stats poster. The build becomes a series of stages, each with an "AI picks" default:
   1. **Content.** A new model task turns the request into an outline of sections. Each section has a heading, its lines, its figures (stat, chart, steps, list) and the visual it asks for (an illustration, a map, a photo, icons). The guards keep every figure exactly as given, and nothing is invented: a business name, map hotspots and the like are left for the owner. The owner checks and edits the outline before anything is designed. With only a topic, "write it for me" drafts the outline, researching public facts.
   2. **Size and look.** Any size: A3, A2, a custom width × height in mm or px, or a tall scrolling infographic. The colours the brief names are applied, including dark designs (a dark variant of each style), and the type scale follows the size.
   3. **Background.** Plain, a pattern, a gradient, or a generated texture or scene, checked for text contrast.
   4. **Pictures and vectors, per section.** Each section's visual is filled before layout. Charts are drawn by code (donut and column join bars), a world map is a public-domain vector, and icons go on list items and steps. Illustrations are generated (no text, reviewed by the AI), stock photos are used where they fit, or the owner uploads their own. Each one can be picked, generated or skipped.
   5. **Layout in code.** New compositions place sections as panels: a grid of cards, stacked bands, or a lead section with smaller ones. Each panel keeps its heading, figure and visual together. Panels are sized by their content, then the text fitter, the page checks and the AI page review run.
   6. **Output.** Export at the chosen size, as PDF or PNG.

**What we will not build**

- Ad creatives with generated people or products (principle 1).
- Anything that imitates real records: receipts, IDs, fabricated reviews or testimonials. Testimonial cards use only quotes the user supplies.
- Logo generation.

## Architecture overview

Nine components share one scene graph per format, and every scene takes its content from the project's single menu document. Five components build a scene, one renders it, and three check, edit and export it. No component talks to another directly; each reads the scene and returns a scene or a patch.

| Build the scene, in order | Single source of truth | Render, check, edit, ship |
| --- | --- | --- |
| Brief parser: prompt to brief JSON | Scene graph: versioned JSON of layout, nodes and assets, with content in the menu document; every change is a patch | Renderer: scene to HTML/CSS, pure code |
| Style picker: tokens, fonts, layout grammar | | Checker and fixer: DOM checks, vision critique; sends patches back |
| Layout planner: grid slots, never pixels | | Editor: human and AI patches; sends patches back |
| Asset service: find, rank, crop, cut out | | Exporter: PNG, PDF, live web menu |
| Text fitter: bind content, fit to slots | | |

The build steps on the left each write their part of the scene in order. The renderer reads the scene, and the checker and editor send patches back to it, so an automatic fix and a manual edit are the same operation.

## The scene graph

A project holds one **menu document** and one **scene** per format. Both are versioned JSON that components read and patch. The HTML is always derived from them and is never edited directly. Content lives only in the menu document, so changing one price updates the print menu, the social post and the web menu together.

**Menu document** (one per project)

| Field | Holds | Written by |
| --- | --- | --- |
| `version` | Schema version, for migrations | System |
| `title` | Restaurant name and headline copy | Brief parser, editor |
| `sections` | Sections keyed by ID, each with a name and an `order` list of item IDs; `sectionOrder` sets their sequence | Brief parser, editor |
| `items` | Dishes keyed by ID: name; one price or several variants (half and full, sizes); diet mark (veg, non-veg, egg); tags; availability; add-ons; and a description only when the user gave one | Brief parser, editor |
| `notes` | Menu-wide lines such as GST, service charge and allergen notes | Brief parser, editor |
| `history` | Ordered patches (RFC 6902 JSON Patch) with author: AI or user | All |

**Scene** (one per format)

| Field | Holds | Written by |
| --- | --- | --- |
| `version` | Schema version, for migrations | System |
| `menu` | ID of the menu document this scene renders | System |
| `canvas` | Size, unit, bleed, safe area, grid (columns, rows, gutter, margin) | Brief parser, layout planner |
| `pages` | How many pages the scene runs to: 1, or a sequence (a carousel, slides, both sides of a leaflet). Every page has the canvas size and grid; each node names its `page` | Layout planner, editor |
| `style` | Style ID plus any token overrides (palette, type scale) | Style picker, editor |
| `assets` | Asset records: source, licence, focal point, crop, processing applied | Asset service |
| `nodes` | Visual elements keyed by ID: type, grid slot, z-order, type role, fit rules, bindings to the menu document and to `assets` | Layout planner, text fitter, editor |
| `history` | Ordered patches (RFC 6902 JSON Patch) with author: AI, checker or user | All |

**Content kinds.** The menu document is the first kind of a general *content document*. The document gains a `kind` field (`menu`, `price-list`, `offer`, `event` or `announcement` in tier 1) and typed `blocks` keyed by ID, with `blockOrder` setting their sequence:

| Block | Holds | Used by |
| --- | --- | --- |
| `text` | A headline, kicker, body line or fine print, in the user's words | All kinds |
| `offer` | The offer as the user wrote it ("20% off", "Buy 1 get 1"), shown with emphasis | Offers |
| `when` | A date, time or range as the user wrote it, plus an ISO date when one can be read | Events, offers, announcements |
| `place` | A venue or address | Events |
| `cta` | A call to action ("Book now", "Order on WhatsApp") and an optional link, which also becomes the QR code | All kinds |
| `stat` | One key figure as the user wrote it ("98.6%", "₹38 lakh") and what it counts | Stat posters, any poster |
| `chart` | Labelled rows, each a number the bar is drawn from and, if written differently, the figure as printed ("₹1.2L") | Chart posters, any poster |
| `steps` | Numbered steps in order; the numbers are drawn, not stored | Any poster |
| `table` | Column headings and rows of cells, such as a timetable or a comparison | Any poster |

Sections and items stay as they are, so a price list is a menu without diet marks, and an offer poster can still list a few products with prices. Bindings use the `content:` prefix (`content:/blocks/headline/text`); the older `menu:` prefix still works. Tier 2 adds blocks for stats, charts, steps and tables (built in step C), and later people, together with the node types that draw them: `stat`, `chart`, `steps` and `table` nodes bind to a whole block (`content:/blocks/sales`). Charts are horizontal bars in one colour from a zero baseline, each value printed at its bar's tip; two checks guard them. Every number printed on the page must be one the content holds, and every bar's length must be its value's share of the longest. The brief's guards check the other link: every figure in the content comes from the input, and a bar's printed figure contains the number it is drawn from.

**Page sequences** (built in step D). A poster too full for one page runs across several instead of losing content: the planner sets `pages`, and code splits the content. The first page leads with the headline, photo and offer; the body flows on in the poster's order; the call to action, QR code and fine print close the last page. Later pages carry the business name small at the top. A chart, table or steps list can break between rows, never leaving fewer than two on a page, and its node then shows a `range` of rows. A table repeats its header, steps keep counting, and a split chart keeps one scale and one baseline on every page. One type scale holds across the pages. A coverage check confirms that every block is on some page and every row prints exactly once. The rule-based planner adds pages only when one page overflows, and before any fallback that would leave content out. Formats allow up to 10 pages (2 for A4 and A5, 1 for a table tent). Menus and price lists run across pages the same way (built next in step D). A full menu too long for one A4 page goes on both sides of the sheet rather than into small type. On a social format, a carousel shows the whole menu, where a single post shows a selection. A section breaks between dishes, two or more each side, and repeats its heading; price columns are set from the whole section, so they line up on every page. Adding, hiding or removing dishes re-deals a split section. The owner can add or remove a page in the editor. Export gives one PNG per page and a multi-page PDF.

Everything is keyed by ID rather than stored in arrays, and order is kept in explicit `order` lists. A patch path such as `/items/m1/prices/1/amount` or `/nodes/hero/frame/x` therefore stays valid when dishes are reordered or two edits arrive together.

Measured boxes are not part of either document. The checker reads each node's real bounding box from the render and stores it in a render cache keyed by scene version, so `history` holds only real edits.

Node types for v1: `image`, `text`, `item-list`, `shape`, `divider`, `group`, `qr`. Each node is placed in one of two modes. **Auto** nodes sit on a grid span (`col: [1, 6]`, `row: [8, 15]`), never pixel coordinates; the browser computes their real positions and the checker records them in the render cache. **Manual** nodes have been moved or resized by the user and store exact coordinates, as the next section describes.

The menu document. Butter chicken has two price variants. No item has a `desc`, because the user gave no descriptions and did not ask for any:

```json
{
  "version": 1,
  "id": "menu_1",
  "title": "Spice Route Kitchen",
  "sectionOrder": ["starters", "mains", "desserts"],
  "sections": {
    "mains": { "name": "Mains", "order": ["m1", "m2"] }
  },
  "items": {
    "m1": { "name": "Butter chicken", "diet": "non-veg", "available": true, "tags": ["spicy"],
            "prices": [ { "label": "Half", "amount": 240 }, { "label": "Full", "amount": 420 } ] },
    "m2": { "name": "Dal makhani", "diet": "veg", "available": true,
            "prices": [ { "amount": 280 } ] }
  },
  "notes": ["Prices exclude GST"]
}
```

The A4 scene that renders it:

```json
{
  "version": 1,
  "menu": "menu_1",
  "canvas": { "w": 210, "h": 297, "unit": "mm", "bleed": 3,
              "grid": { "cols": 12, "rows": 16, "gutter": 5, "margin": 14 } },
  "style": { "id": "editorial-warm", "overrides": { "accent": "#B5462E" } },
  "assets": {
    "a1": { "src": "upload:ab12", "licence": "user-owned", "focal": [0.4, 0.6], "ops": ["crop", "grade:warm"] }
  },
  "nodes": {
    "hero": { "type": "image", "z": 0, "slot": { "col": [1, 12], "row": [1, 5] }, "asset": "a1", "fit": "cover" },
    "title": { "type": "text", "z": 1, "role": "display", "slot": { "col": [1, 8], "row": [6, 7] },
               "bind": "menu:/title", "fit": { "minPt": 28, "maxPt": 54 } },
    "mains": { "type": "item-list", "z": 1, "slot": { "col": [1, 6], "row": [8, 15] },
               "bind": "menu:/sections/mains", "variant": "dotted-leader" }
  }
}
```

## Placement and user edits

User changes are preserved. When someone moves or resizes an element, the scene records exact coordinates and marks those properties as theirs. The AI changes only what the user has not touched, and nothing is regenerated wholesale unless the user asks.

| Node field | Holds |
| --- | --- |
| `placement` | `"auto"` (on a grid span, owned by the layout planner) or `"manual"` (moved or resized by the user) |
| `frame` | For manual nodes: `x`, `y`, `w`, `h` and `rotation` in the canvas's units (mm for print, px for social) |
| `userSet` | The properties the user changed, such as `["position", "size", "fontSize"]`; the AI may change any property not listed |
| `snapped` | What the node snapped to (a grid line or another node), so alignment survives later edits |

```json
"hero": { "type": "image", "placement": "manual",
          "frame": { "x": 14, "y": 48, "w": 120, "h": 86, "rotation": 0 },
          "userSet": ["position", "size"], "snapped": ["grid:col-1", "node:title"],
          "asset": "a1", "fit": "cover" }
```

- **Redesigns keep user changes.** "Try another style" or "fit this on one page" re-plans only auto nodes and treats manual nodes as obstacles. Only an explicit "Reset layout" or "Redesign from scratch" clears `userSet` and returns nodes to auto.
- **Ownership is per property.** A user who resized a photo owns its size; the AI can still swap the image or re-grade its colour.
- **Content changes never move a user's box.** Longer text inside a manual box shrinks within its size range; if it still does not fit, the user gets a warning instead of a moved box.
- **The checker warns, but never fixes, manual nodes.** Overlaps and low contrast on user-placed elements are flagged for the user to decide.
- **Snapping is on by default.** Dragged elements snap to the grid and to other elements; a modifier key, or a toggle on touch devices, turns it off.
- **Every move is a patch marked with its author** (user, AI or checker), so undo, history and "what did the AI change?" all work.
- **Layout is per format; content is shared.** Moving an element on the A4 menu does not move it in the Instagram post, because each format is its own scene. Price and text edits patch the menu document, so they update every format.

## Component contracts

Each component has one input and one output shape, so each can be built, tested and replaced on its own. The checker and editor return patches, never HTML.

| Component | Input | Output | Done by | v1 scope |
| --- | --- | --- | --- | --- |
| Brief parser | Prompt, pasted menu text, photo of an old menu, uploads | Menu document + `canvas` + tone and brand fields | LLM with structured output | Menu text and format choice |
| Style picker | Brief | `style` (ID + token overrides) | User picks from 3 previews, AI suggests | 3 to 5 designer-built styles |
| Layout planner | Brief + style + manual nodes (kept as obstacles) | `nodes` with grid slots, no assets yet | LLM, checked against schema and style rules | Pick and adjust from 5 to 8 compositions per style |
| Asset service | Image slots (subject, mood, aspect, palette) | `assets` records bound to nodes | Search APIs, ranking model, image tools | Uploads, stock search, generated patterns and backgrounds, focal-point crop; background removal later |
| Text fitter | Text slots + menu document | Type role and size limits per text node | Code using real font metrics | Shrink within range, reflow, flag |
| Renderer | Scene | HTML/CSS with `data-node-id` on every element | Code (pure function) | CSS Grid, tokens as CSS variables |
| Checker + fixer | Rendered page | Issue list tied to node IDs, then patches; measured boxes in the render cache | Code checks + vision model + LLM | Overflow, overlap, contrast, margins; 3 fix loops max |
| Editor | User action or AI instruction | Patches | User, or LLM scoped to the selection | Inline text, swap image, snap-to-grid drag, restyle |
| Exporter | Final scene | PNG, PDF, hosted web menu + QR | Headless Chromium | PNG, RGB PDF, web menu |

## Component specs

### 1. Brief parser

Turns whatever the user gives into a structured brief that matches the schema.

- Inputs: free text ("A4 menu for my café, warm and minimal"), pasted menu text, a CSV or spreadsheet, a PDF or Word document (its text is read; a scanned PDF is read like a photo), and photos of an existing menu, flyer or board (read by a vision model). Photos the owner means to show (dishes, the shop, a logo) go to the asset library instead of being read. (Built.) A file becomes plain text first, which the owner checks and corrects before the brief is read from it, so the guards check every price against what the owner saw. A Word file is read from its XML, with tabs and table cells kept so a dish stays on the line with its price. A PDF with a text layer is rebuilt line by line from where its text sits, and a two-column page is read one column after the other; a scan, and a photo, are transcribed by the model, digit for digit, with [?] for anything unreadable.
- Pulls out format and size, every dish with its price or price variants and diet mark, menu-wide notes, tone words, brand colours and logo.
- Asks at most two questions, and only when required content is missing (no prices, no format). Otherwise it picks sensible defaults and states them.
- Chooses defaults rather than asking: a format, a style, a missing business name. It asks only for the owner's own facts the design cannot be made without. Public facts the owner asks for but does not give are searched for (Tavily, when TAVILY_API_KEY is set), and the brief is read again with the results as sources; the guards then check every figure against the owner's text and the sources, and a credit line names the sites. (Built.)
- Never invents menu items, prices or descriptions. It keeps a dish description only when the user's input has one; the AI writes descriptions only when the user explicitly asks.

### 2. Style picker

A style is the product's main source of taste and its moat. Each style is built by a designer and has three parts:

- **Tokens:** font pairing, type scale, palette rules, spacing scale, corner and rule weights.
- **Layout grammar:** the compositions it allows and their rules (for example: hero image at least 40% of the height, headline aligned to the top-left, prices right-aligned with dotted leaders).
- **Decor kit:** SVG dividers, ornaments, frames and badge shapes that fit the style.

The user sees three thumbnails rendered with their own content, not placeholder text, and can open the rest of the library from there. The palette can come from the brand or be pulled from the hero photo.

### 3. Layout planner

Chooses a composition from the style's grammar and turns it into grid slots.

- Estimates how much room the text needs (character count × type size per role) before reserving space, so content decides the layout.
- Outputs only grid spans, z-order and type roles. Never pixel positions.
- The output is checked against the schema and the style's rules. If it fails, the planner retries with the errors attached, up to 3 times.
- v1 picks one of 5 to 8 compositions per style and adjusts its parameters. Freeform composition comes later, once the checker is reliable.

### 4. Asset service

Fills each image slot with a real, licensed, well-cropped image.

- Each slot query carries subject, mood, orientation, aspect ratio and target palette.
- Sources, in priority order: user uploads, brand kit, licensed and openly licensed stock (Openverse, which needs no key, is built; Pixabay and Pexels with a key come next), then generated images. Images are copied into the library, never hotlinked; web pages are never a source of images (principle 7).
- Generated images, in two kinds. Patterns and textures (grain, dots, lines, waves) are drawn by code as vector art in the style's colours: free, instant and identical in every export. Backgrounds, moods and scenes come from an image model when one is configured: Cloudflare Workers AI (FLUX.1 schnell, free daily allowance) first, then Gemini when its key has image quota. Prompts forbid text, people and the owner's own dishes and products.
- A background sits behind every page of every format under a wash of the paper colour. Unless the owner sets the wash, each format gets the lightest wash under which every line of text passes the contrast check, measured over the real background.
- Candidates are ranked by an image–text embedding for subject match, plus colour harmony with the palette.
- Processing: crop around the focal point to the slot's aspect ratio, background removal for cutouts, colour grading or duotone to match the palette, and a resolution check against print size.
- Every asset stores its source and licence for the user's records.
- For named dishes, prefer the restaurant's own photos. A stock photo of a dish shown as theirs misleads diners, so stock is used for mood, ingredients and textures.
- Pictures and vectors in every design, in four steps (asked for on 2026-12-12):
  1. Pictures by default. The brief names what a picture should show: a scene, place or mood, never one of the owner's named dishes or products. Each design's photo slot is filled from stock before the owner first sees it, ranked by fit to the slot, resolution for the format and how well it matches. The owner can swap it, and nothing prints "Your photo here". Built on 2026-12-12: when a library has nothing for every word, fewer words and then any shape are tried; results tagged with people, the military or weapons are dropped, since people would pass as the owner's staff; a stock photo is copied in at creation, not as an undo step. Since then, also built on 2026-12-12: after the look is picked, a Pictures screen lets the owner bring their own photos, have the AI find stock photos, have it generate a picture (separate buttons), or use none. The AI looks at each picture before it goes in: a vision review turns down pictures with people, text, logos, watermarks, the owner's own products, poor quality or a poor fit, and the owner is told why ("of 6 it looked at, 6 showed people"). With no fitting picture the page is laid out without a photo slot. Every new design is then reviewed by the AI as a whole page, with measured empty space, and what it still finds wrong is listed as an issue to fix.
  2. Vectors. Icons beside stats, steps, dates, places, calls to action and contact lines, plus ornaments (dividers, frames, corner pieces, offer bursts, festival motifs). They come from open-licensed icon sets bundled with the engine and from shapes drawn by code in the style's colours, and the owner can change or remove each one. Built on 2026-12-12. Icons: 101 Lucide icons (ISC licence), drawn in the accent at the size of the text beside them. Rules choose them for dates, times, places, calls to action, contact lines and stats whose label says what they count; section headings get one only when the owner picks it. The owner can pick, hide or reset each one in the content panel or by asking ("put a phone icon on the emergency line"). Ornaments: a page decor (frame, corners, stars, confetti, diyas or leaves) drawn by code in the design's colours, only inside the page margin and under every element, and a motif in the middle of dividers (diamond, dots, flourish or star). A festival's motif is chosen automatically (diyas for Diwali, stars for other festivals), and editorial styles get a diamond divider. They are chosen in the Properties panel or by asking, and kept through new layouts. Offer bursts are not built yet.
  3. Generated pictures. When stock has nothing that fits, or the owner asks, the image model draws a scene or mood under principle 1, stored and credited as generated. Built on 2026-12-12 with Cloudflare Workers AI (FLUX.1 schnell) and Gemini as a fallback: the prompt is checked against the never-drawn list (people, hands, text, logos, plated food and the owner's item names), the AI reviews the result, and a rejected picture is drawn again once with what to avoid. The keys were added on 2026-12-12, and these parts were built and run live the same day:
     - When no stock photo passes the AI's look, a picture is drawn instead. When today's allowance is used up, "Generate" finds a stock photo instead. A picture drawn before for the same subject, colours and shape is used again.
     - In the editor, the photo panel's Generate tab draws two versions from words the owner can change. The AI looks at them together and redraws only what failed. The owner picks one or draws again. Words the rules refuse are refused with the reason, never swapped for others.
     - A daily count (data/generation.json) shows about how many pictures are left. The free 10,000 neurons buy about 100 schnell pictures. Once Cloudflare says the allowance is used up, nothing more is asked until midnight UTC.
     - The prompt asks for a close, simple still life with blank surfaces. Wide rooms came out warped, and books and bottles carried garbled words.
     - In live runs, a picture took 3 s to draw and about 15 s to draw and review, and the AI turned down half or more of the drawings (distortion, garbled words).
     - Still to do (step 4): schnell draws only 1024 px squares, which crop badly into wide slots and print at about 140 ppi on A4. Lucid Origin and Phoenix take a width and height, but cost about 7 times as much.
  4. Finishing. Images are graded or duotoned to the palette, cut out where a design needs it, and checked for print resolution and for text contrast over them. Changes can be asked for in words ("use a warmer photo", "add an icon to each step").

### 5. Text fitter

Places content into text slots and makes it fit without breaking the design.

- Measures with the real font's metrics, not guesses.
- Tries fixes in a fixed order: shrink within the role's size range, then tighten leading within limits, then reflow into more columns, then shorten descriptions (with the user's approval), then flag the problem.
- Never silently drops an item or a price.
- How far body type may grow depends on the content kind. A list grows to fill its page, up to 1.8× the format's base size. A poster's body stops at 1.5×, while its headline and offer size themselves within their own ranges, so the headline stays well above the details.
- Uses Noto fonts as fallbacks for Devanagari and other Indic scripts, so bilingual menus display correctly.

### 6. Renderer

A pure function from scene to HTML/CSS: the same scene always gives the same output.

- Slots become CSS Grid placements, and tokens become CSS custom properties, so switching style re-themes instantly.
- Crops use `object-fit` and `object-position` from the asset's focal point.
- Every element carries `data-node-id`, so the checker and editor can map anything on the page back to the scene.
- The same code runs in the browser editor and the server-side exporter. Snapshot tests catch regressions.

### 7. Checker and fixer

Renders the scene in headless Chromium, finds problems, and fixes them before the user first sees the design. After that it fixes nothing on its own: new issues, and any on manual nodes, are flagged for the user with Fix and Dismiss.

- **Code checks:** text overflow, overlapping elements, colour contrast (including text over photos, by sampling the pixels behind it), safe area and bleed, minimum print size (8 pt), image resolution at print size, missing glyphs.
- **Vision critique:** a screenshot plus a rubric (hierarchy, balance, whitespace, alignment, AI-look tells) sent to a vision model, which returns issues tied to node IDs.
- **Fixer:** an LLM turns issues into patches. After 3 rounds, anything unresolved goes to the user with a clear note.
- Writes the measured bounding boxes to the render cache, keyed by scene version, for the editor to use.

### 8. Editor

A web canvas showing the same HTML, made editable.

- Tap or click text to edit in place; drag and resize anything freely, snapping to the grid and nearby elements; swap an image from the asset panel; switch style in one click.
- Moves and resizes are stored as manual placement and kept through redesigns (see Placement and user edits).
- A content panel shows the menu document as a table: name, price or variants, diet mark and availability, plus a description where the user added one. Editing a price there updates every format.
- AI commands work on the selection: "make this section stand out", "add a combos section", "make it fit on one page".
- Structure changes as well as words. The content panel adds, removes, retypes and reorders lines, figures, sections and items (drag by the handle), edits notes and the line under the name, and changes the kind. The workspace adds and removes formats, sets the page, text and accent colours, and picks a layout per format, offering only layouts that can hold the content. An edit that changes the structure (the kind, the parts in order, which sections have items, a subtitle or notes appearing) lays every format out again. The new layout keeps the style and colours, the photo, the background, the layout and page count the owner chose, and every element placed by hand that is still on the same page. A chosen layout that no longer suits the content is let go, and the owner is told. Built (step 1 of editing).
- Asking for a change in words. A box under the canvas, and one on the "Here's what we found" card, take a request such as "add a chart of these figures and use dark green". A model task "edit" lists each part of the request, then answers with the editor's own actions, each tied to its part. Code checks them before anything changes:
  - Every word and figure must come from the project's sources: the owner's text, the pages found by search, every request so far, and the content as it is. These sources are stored with the project.
  - New words are allowed only when the owner asks for them ("catchier", "reword", "translate"). Figures never are.
  - Diet marks only when the owner gives them.
  - Every part of the request has an action, or the reply says why not.
  - A chart or stats poster must have its figures.
  - The content edits are tried in order, then the editor applies them all as one batch. That means one layout, one undo step, and nothing kept if any action is refused.
  - What fails goes back to the model, up to twice.
  The owner sees what changed, as a sentence per action, with an Undo. Words the AI wrote are pointed out to be read before publishing; a request that cannot be done is answered in words. Built (step 2 of editing).
- Web searches inside edits. A request for public facts nobody gave ("add a chart of India's solar capacity by year") lists searches instead of asking. The pages found come back as sources, and the whole request is answered from them:
  - Figures are copied exactly and labelled with what the page says they count ("added each year" is not total capacity).
  - A "Source:" line goes last and is added only with the figures it credits. The pages used join the project's sources, so a later request can use them without searching again; figures taken from saved pages are pointed out too.
  - If the search finds nothing, the rest of the request is still made and the reply says what is missing.
  Guards that came from live runs: a change to the owner's own lines is left out unless the request is about them. A removal needs a word such as remove or replace, and the kind changes only when a kind is named. A new figure written over one of the owner's lines is added after it instead. Figures added together stay together, nothing new goes above the headline unless asked, and a bar may not be labelled with its own figure. Built (step 3 of editing).
- Asking about the selection. With an element selected (a line, a section, a chart, the stats), the ask box shows "About the chart" and "this", "it" and "these" in the request mean that element; the selected line may change without being named. Under the box sit up to four suggestions written for what is selected, offered only where they can work:
  - "Replace these figures with one chart" only when the figures share a unit.
  - "Bring it up to date from the web" only for figures a page was credited for, never for the owner's own.
  - With nothing selected, suggestions for the whole design, such as a catchier headline, an Instagram story or a darker accent.
  Guards that came from live runs: a chart never mixes units, or calendar and financial years, and bars found on the web come from one page. When a stats poster's figures become a chart, the poster becomes a chart poster. A change that leaves everything as it was is reported as no change. A request for the latest figures always searches, and the "Source:" line is rewritten to name the pages used. Built (step 4 of editing).
- Every action is a patch, giving undo, redo and version history, with each change marked as the user's or the AI's.
- Works on phone, tablet and desktop; the layout per device is in Product experience.

### 9. Exporter

Turns the final scene into the files and links the user needs.

- v1: PNG at 2×, PDF from Chromium (RGB), and a hosted, mobile-friendly web menu with a QR code.
- Later: print-ready PDF with bleed and crop marks, CMYK conversion, and direct ordering from a print partner.
- One content set feeds several scenes: A4 menu, table tent, Instagram post and story. Each format is its own scene, sharing the same menu document.

## Tech stack

TypeScript from end to end, so the renderer and schema are shared by the editor, the API and the exporter.

| Layer | Choice | Why |
| --- | --- | --- |
| Schema | TypeScript types + Zod (exported as JSON Schema) | One definition validates LLM output, API calls and stored scenes |
| Patches | RFC 6902 JSON Patch (`fast-json-patch`) | Standard format; gives history, undo and audit for free |
| Editor | React + TypeScript; scene rendered in an isolated iframe | The editor's styles cannot leak into the design |
| Renderer | Plain TS module: scene → HTML string + CSS | Runs the same in browser and server |
| LLM | A frontier model with structured output and vision (Gemini during development, on the free tier) | Brief parsing, layout planning, fixing and critique |
| Render, check, export | Playwright + headless Chromium | Real layout engine for measuring, screenshots and `page.pdf()` |
| Image processing | `sharp` for crop, resize and grade; an open background-removal model or a hosted API | Fast, cheap, runs on the server |
| Asset search | Unsplash and Pexels APIs; image–text embeddings stored in Postgres + pgvector | Licensed sources; ranking by meaning, not keywords |
| Fonts | Google Fonts / Fontsource (open licences); Noto for Indic scripts | Free to embed in exports |
| Backend | Node + Postgres + object storage (S3 or R2) + a job queue (BullMQ) | The render-check-fix loop runs as background jobs |

Each stock API has its own terms on attribution, hotlinking and caching. Review them before launch and store the licence with every asset.

## Build roadmap

The plan reaches a paid pilot in about 20 weeks, assuming a team of two or three. It builds the backbone first: the scene schema, renderer and styles are where the not-AI-looking quality comes from, so they come before any AI. A phase ends only when its gate is met.

| Phase | Weeks | Builds | Gate to move on |
| --- | --- | --- | --- |
| 0 · The spine | 1 to 3 | Scene schema v1, renderer, 3 designer-built styles; hand-written scenes export to PNG and PDF | 10 hand-written menus render with zero layout bugs; a designer rates them 4/5 or higher |
| 1 · AI composition | 4 to 7 | Brief parser, layout planner, text fitter, schema validation; test set of 50 real menus | 80% of the 50 test menus produce a valid scene on the first pass |
| 2 · Quality loop | 8 to 10 | Code checks, vision critique, fixer patches (3 rounds max); first blind test against designer-made menus | 95% of designs show zero issues; owners pick ours or tie in 50% of blind pairs |
| 3 · Editor and assets | 11 to 15 | Asset service: uploads, stock search, crop, background removal. Editor: free move with snapping, content table, AI edits, history | An owner changes a price and exports every format in under 2 minutes |
| 4 · Pilot | 16 to 20 | Multi-format export, hosted web menu with QR, print-ready PDF; 10 to 20 pilot restaurants | 10 or more paying restaurants; 70% update a menu at least monthly |

If a gate fails, the next phase waits. A failed gate in phase 1 or 2 usually means the styles or the schema need work, not the prompts.

**Beyond menus.** The content-model step starts during phase 3, because every later kind depends on the schema and the editor is still being built against it. The tiers then follow in order (see Scope beyond menus). Each one ends at its gate.

| Step | Builds | Gate to move on |
| --- | --- | --- |
| A · Content kinds | Content document with `kind` and blocks, the `content:` binding, a kind-aware brief parser, a content panel that edits blocks | Every menu test and the 45-layout rules sweep pass unchanged; one non-menu kind runs through the brief, planner, fitter, editor and export |
| B · Tier 1 | Price list, offer, event and announcement kinds, with poster compositions and styles for them; a test set of 30 real briefs per kind | Per kind: 80% valid on the first pass and 95% with zero issues; owners pick ours or tie in 50% of blind pairs against designer-made posters |
| C · Infographics | `stat`, `chart`, `steps` and `table` nodes and their checks; a stat-poster and a chart kind | Every number on the page matches the input (checked automatically, 100%); 95% with zero issues; a designer rates them 4/5 or higher |
| D · Multi-page | Page-sequence scenes, carousels and two-page explainers (posters and menus built; brochures and trifolds next) | Content flows across pages with nothing dropped; 95% with zero issues |

## Risks and open questions

The two biggest risks are style quality and print output. A weak style library makes the product look like every other tool, and bad print files lose restaurant customers on day one.

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Style library looks generic | High: the whole value proposition | Hire or partner with a designer early; blind-test styles against human-made menus |
| Print output is wrong (RGB colour shift, no bleed, low resolution) | High for menus | Resolution and bleed checks from v1; CMYK and print partner in phase 4; test prints every release |
| Real menus are messy (60+ items, long names, two languages) | High | Text fitter with fixed fallbacks; a test set of 50 real menus from day one |
| Indic script shaping and line breaks | Medium | Noto fonts, Chromium text shaping, native-speaker review |
| Image licensing breaches | High (legal) | Licensed sources only; licence stored per asset; no scraped images |
| Stock dish photos mislead diners | Medium (trust) | Restaurant's own photos for named dishes; stock only for mood and texture |
| LLM layouts vary in quality | Medium | Constrained compositions in v1, schema validation, checker loop |
| Vision critique adds cost and delay | Medium | Code checks first; vision only on the final candidate; cache results |
| Large competitors (Canva, Kittl, Adobe Express) | Medium | Own the menu niche: content as data, multi-format sync, price updates in seconds |
| Going beyond menus dilutes the niche | Medium | Generalise the content model once, then add one kind at a time, each behind its own gate, for the same small-business customers first |
| A chart or stat misstates a number | High (trust) | Charts are rendered from the data, never drawn; a checker compares every figure on the page with the input |

**Open questions**

- [ ] Build the first styles in-house, or hire a designer from week 1?
- [ ] Pricing: subscription per restaurant, per export, or bundled with printing?
- [ ] Which print partner, and does print ordering belong in the pilot?
- [ ] Which languages for v1: English only, or English plus Hindi?
- [x] Hosted web menu: in v1. It is in the exporter's v1 scope, in phase 4 of the roadmap, and a default format in setup.

## Success metrics

The one metric that matters most is the blind test: do restaurant owners pick our menus as often as designer-made ones? The rest show whether the pipeline is reliable and whether customers keep coming back. Targets are proposals to revisit after phase 1.

| Metric | How it's measured | Pilot target |
| --- | --- | --- |
| Blind preference vs designer | Owners shown ours vs a human-made menu with the same content, unlabelled | Ours picked or tied in at least 50% of pairs |
| First-pass valid scenes | Share of planner outputs that pass schema and style rules first time | 80% or more |
| Clean after the fix loop | Share of designs with zero checker issues when first shown to the user | 95% or more |
| Time to first design | From submitting the prompt to a finished preview | Under 60 seconds |
| Price-change turnaround | Open the editor, change a price, export all formats | Under 2 minutes |
| Repeat use | Pilot restaurants updating a menu at least once a month | 70% or more |
| Numbers match the input | Share of figures on the page (prices, dates, stats, chart values) found in the user's input | 100% |
| Paying pilots | Restaurants paying at the end of the pilot | 10 or more |
