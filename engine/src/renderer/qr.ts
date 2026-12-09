import QRCode from "qrcode";

/**
 * A real, scannable QR code as inline SVG, drawn in the current text colour.
 * QRCode.create is synchronous and deterministic, so the renderer stays a pure function.
 */
export function qrSvg(url: string, label: string): string {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
  const quiet = 4;
  const size = modules.size + quiet * 2;
  let path = "";
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
    }
  }
  return `<svg class="ms-qr-code" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label}" shape-rendering="crispEdges"><path d="${path}" fill="currentColor"/></svg>`;
}
