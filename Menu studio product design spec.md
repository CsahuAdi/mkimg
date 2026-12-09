# Menu studio: product design spec

Dec 6, 2026 · @chiranjan

## Overview

The design shows Menu studio from first input to everyday editing in five screens: two setup steps on desktop, then one workspace laid out for desktop and for phone. The canvas is the centre of every editing screen, and the menu content is always one tap away. It is written from the current [design canvas](https://claude.ai/artifact/PsKZL4zqEp1dZfov5JP2kz).

**Screen flow**

- Setup, on desktop: Start from your menu → Pick a look → the workspace.
- The workspace: Workspace on desktop, or Workspace on phone on a small screen.
- On the phone, the Menu tab opens the Phone menu sheet over the canvas, and Done returns to the canvas. The desktop shows the same content as a side panel instead.

## Visual language

The app is quiet and neutral so the customer's menu is the most colourful thing on screen. It uses one ink colour for actions, one blue for selection, and amber only for warnings.

### App colours

| Role | Hex | Used for |
| --- | --- | --- |
| Ground | `#F6F5F2` | Page background |
| Panel | `#FFFFFF` | Side panels, cards, top bar, sheets |
| Canvas backdrop | `#ECEBE6` | Area behind the design page |
| Track | `#F1F0EC` | Segmented controls, logo-adjacent tags, icon tiles |
| Border | `#E4E2DD` | Hairlines, inputs, outlined buttons and chips |
| Ink | `#1B1B1A` | Text, primary buttons, selected states, logo mark |
| Secondary text | `#55544F` / `#6B6A66` | Helper text, labels, inactive tabs |
| Selection blue | `#2563EB` | Selection outline and handles, size badge, links, focused input |
| Info tint | `#EFF4FF` | Note explaining manual placement |
| Warning | `#D97706` dot, `#FEF6E7` tint, `#8A4B0A` text | Checker issues and missing data |

### Type

| Use | Font | Size and weight |
| --- | --- | --- |
| Page titles (onboarding) | Inter | 32–34 px, 600 |
| Panel and card headings | Inter | 15–18 px, 600 |
| Body and inputs | Inter | 13–16 px, 400–500 |
| Section labels | Inter | 11.5 px, 600, uppercase, tracked |
| Menu styles (inside the canvas only) | Fraunces, Oswald, Space Grotesk | Set by each style |

### Shared components

- **Buttons:** primary is solid ink (40–50 px tall); secondary is white with a border; dashed outline for "add" actions.
- **Segmented controls:** format tabs on desktop, Auto/Manual placement, section filters on phone.
- **Chips:** AI suggestions (outlined); ownership tags (filled ink = yours, outlined = AI may change).
- **Inline-edit rows:** dish name and price as borderless inputs that show a border on hover.
- **Status pill:** checker issue with an amber dot, a Fix button and Dismiss.
- **Selection:** 2 px blue outline, square handles, and a blue size badge in real units (mm).
- **Phone patterns:** floating dark selection toolbar, bottom tab bar, bottom sheet with a grab handle. Every tappable control on the phone is at least 44 px tall.

## Screens

Five screens cover the path from a pasted menu to editing on desktop and phone. All use the same sample restaurant, Spice Route Kitchen, and the same nine dishes so the content can be followed from screen to screen. The menu shows dish names and prices only: the user gave no descriptions, so none appear.

### 1. [Start from your menu](https://claude.ai/artifact/PsKZL4zqEp1dZfov5JP2kz#artboard-Start) (desktop, 1440 × 900)

The user gives what they already have instead of facing a blank prompt.

- Title: "Start with your menu".
- Step bar in the header: 1 Your menu (current), 2 Pick a look, 3 Edit and publish.
- Three input options: **Paste menu text** (selected, with a text box holding the sample menu), **Upload a photo of your menu** and **Import a spreadsheet**.
- "What are you making?" picks formats: A4 menu, Table tent, Instagram post and Web menu with QR are selected; Poster is not. These four formats appear as tabs in the workspace.
- "Here's what we found" shows the parsed result: 3 sections and 9 dishes with prices. Lamb rogan josh is flagged in amber, "No price found", with an Add price field. The later screens show the price the user enters here, ₹480.
- **Choose a look** leads to the next screen.

### 2. [Pick a look](https://claude.ai/artifact/PsKZL4zqEp1dZfov5JP2kz#artboard-Styles) (desktop, 1440 × 900)

The user picks a starting style, previewed with their own menu.

- Title: "Pick a starting look", with the message: switch style any time, and your own edits stay.
- Three style cards, each a preview of the same menu:
  - **Editorial warm** (selected): serif headings, cream paper, dotted price leaders, terracotta accent.
  - **Street bold:** condensed capitals on near-black, yellow prices, full-bleed photo.
  - **Clean modern:** geometric sans on white, round photo, thin rules, one green accent.
- **Show more looks**, which opens the rest of the style library, and **Use Editorial warm**, which leads to the workspace.

### 3. [Workspace on desktop](https://claude.ai/artifact/PsKZL4zqEp1dZfov5JP2kz#artboard-Main) (1440 × 900, fluid)

The main editing screen: menu content on the left, the design in the centre, properties on the right.

- **Top bar:** logo and product name, the project name, format tabs (A4 menu active, Table tent, Instagram post, Web menu, +), undo, redo, Preview and Publish.
- **Menu panel (left):** "Menu" with **+ Add dish**, search, then Starters, Mains and Desserts as editable name and price rows. Paneer tikka masala is tinted amber with "Cut off on the table tent". The footer reads "9 dishes · changes update all 4 formats".
- **Canvas (centre):** the A4 menu in Editorial warm at 62%, showing all nine dishes with names and prices. A checker pill above it reads "Table tent: Paneer tikka masala is cut off" with Fix and Dismiss. The hero photo is selected, with handles and a 120 × 86 mm badge; it is drawn at those proportions, narrower than the text area below it, because the user resized it. Below the page: zoom, "Snap to grid: on" and Show grid.
- **AI bar (under the canvas):** scoped to the selection ("Hero photo"), with suggestions: Warmer colour grade, Try another photo, Crop tighter.
- **Properties (right):** for the hero photo. Placement set to **Manual**, with the note "You moved and resized this. Style changes and redesigns will keep it where it is." X 14 mm, Y 48 mm, width 120 mm, height 86 mm; "Snapped to grid column 1 and the title"; Reset to auto layout. A "Who can change what" block shows **Yours:** Position, Size and **AI may still change:** Image, Colour grade, Crop. The image block shows the source (your upload) and a Replace button.

### 4. [Workspace on phone](https://claude.ai/artifact/PsKZL4zqEp1dZfov5JP2kz#artboard-Phone) (390 × 844)

The same project as a full-screen canvas.

- Header: back, a format menu (A4 menu) and Publish.
- The A4 page fills the width. Butter chicken is selected, with a floating toolbar: Edit, Price, Style.
- AI bar: "Change Butter chicken…" with suggestions Mark as chef's pick, Add a photo, Make it larger.
- Bottom tabs: Canvas (current), Menu, Style, Add.

### 5. [Phone menu sheet](https://claude.ai/artifact/PsKZL4zqEp1dZfov5JP2kz#artboard-PhoneMenu) (390 × 844)

The fast lane for content updates, opened from the Menu tab.

- A bottom sheet over the dimmed canvas, with a grab handle, "Menu" and **+ Add dish**.
- Section filters: Starters · 3, Mains · 4 (current), Desserts · 2.
- Butter chicken's price is being edited from ₹420 to ₹450, with the note "Was ₹420. Updates the A4 menu, table tent, Instagram post and web menu."
- Other mains as editable rows, **+ Add a main**, and **Done**.

## Interaction rules

The screens show seven rules. Together they make the canvas the final output, keep the menu data as the single source, and keep the user in charge of anything they change by hand.

1. **Content is entered once and shared by every format.** Prices and names live in the menu list. A change there updates all formats, and the screens say so where it happens (desktop panel footer, phone sheet note).
2. **The menu shows only what the user gave.** Dish descriptions appear only when the user adds them or explicitly asks the AI to write them. The AI never adds menu copy on its own.
3. **Hand edits belong to the user.** A moved or resized element switches to Manual placement and shows its exact position and size in mm. Redesigns and style changes keep it in place; only Reset to auto layout hands it back.
4. **Ownership is shown per property.** The properties panel separates what the user owns (position, size) from what the AI may still change (image, colour grade, crop).
5. **Snapping is on by default.** The canvas footer shows "Snap to grid: on", and properties say what the element snapped to.
6. **The AI works on the selection.** The AI bar names the selected element and offers short suggestions next to a free-text box. It never acts on the whole design unprompted.
7. **The user's work is flagged, never silently changed.** The checker fixes a generated design before it is first shown. After that, and always on anything the user placed by hand, it flags instead: a pill with Fix and Dismiss, with the matching menu row tinted amber. Missing data during onboarding is flagged the same way.

## Not yet designed

The design covers setup and the A4 editing view. These parts of the product have no screens yet:

- [ ] The other formats in the editor: table tent, Instagram post and web menu with QR
- [ ] Publish and export: print PDF, images, the hosted web menu and its QR code
- [ ] The checker's Fix result, and what the AI's 2 to 3 options look like when offered
- [ ] Asset panel: replacing a photo, stock search, cropping and background removal
- [ ] Style switching after edits, showing that manual elements stay put
- [ ] Version history and the record of user versus AI changes
- [ ] Tablet layout
- [ ] Projects home, empty states, errors, and onboarding while a photo is being read
- [ ] Bilingual menus (for example English and Hindi)
- [ ] Linked selection: picking a menu row highlights its element on the canvas, and picking an element opens its row
- [ ] Adding dish photos and a logo during setup (the hero is labelled "your upload", but setup has no step for it)
- [ ] The snapping toggle on touch devices
- [ ] Adding dish descriptions when the user asks for them, and how they show in the menu panel

"Menu studio" is a working name, the brown blocks stand in for photos, and the restaurant and dishes are sample content.
