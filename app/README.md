# Menu studio editor

The Phase 3 workspace: setup (paste a menu, pick a look) and the desktop editor (menu panel, canvas, properties). The page on the canvas is drawn in the browser by the engine's own renderer (`../engine/src/renderer`). Fitting, checks, history and export run on the engine's server.

## Run it

```sh
cd ../engine && npm run serve        # API on http://localhost:8787 (reads GEMINI_API_KEY from engine/.env)
npm run dev                           # editor on http://localhost:5173, proxying /api to the engine
```

Or build once (`npm run build`). The engine's server then serves `app/dist` at http://localhost:8787.

Without a Gemini key, you can still open a sample menu from the home screen. Reading a pasted menu needs the key: one or two requests per menu. Layouts come from the rule-based planner unless "Let the AI plan and review each layout" is ticked.

## What it does

- **Content once, every format:** names and prices are edited in the menu panel. Each edit refits every format (about 1 s for five) and flags problems instead of fixing them silently.
- **Hand placement:** drag or resize anything on the page. It becomes Manual, its position and size become yours, and it snaps to grid columns, rows, margins and other elements. Hold Alt to drag without snapping. Typing X, Y, W or H in the properties panel also places it by hand. Reset to auto layout hands it back.
- **Style switching:** choose a style in the top bar. Hand-placed elements stay where they are.
- **Undo and redo:** Ctrl+Z and Ctrl+Shift+Z, for whole edits including the refit.
- **Export all:** one zip with every format, PDF and PNG for print and PNG for social.
