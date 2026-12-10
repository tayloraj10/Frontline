import { formatPoints } from "./formatPoints";
import { paintCardBackground, type CardBgStyle } from "./cardBackground";

export interface TeamEventShareCardOptions {
  eventTitle: string;
  eventImageUrl: string | null;
  teamName: string;
  teamLogoUrl: string | null;
  teamColor: string;
  totalValue: number;
  submissionCount: number;
  memberCount: number;
  /** Null until anyone has scored. */
  rank: number | null;
  intervalLabel: string;
  bgStyle: CardBgStyle;
}

const BASE = 360;
const SCALE = 3;
const PAD = 22;
const PHOTO_HEIGHT = 190;
const FONT = "system-ui, -apple-system, sans-serif";

function loadImage(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    // One bad image should not blank the whole card.
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fillTruncatedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number) {
  let t = text;
  if (ctx.measureText(t).width > maxWidth) {
    while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
    t = `${t}…`;
  }
  ctx.fillText(t, x, y);
}

/** Cover-fits an image into a box, the canvas version of object-fit: cover. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** The event photo as a banner whose lower half dissolves into the card background. */
function drawFadedPhoto(ctx: CanvasRenderingContext2D, img: HTMLImageElement) {
  const layer = document.createElement("canvas");
  layer.width = BASE * SCALE;
  layer.height = PHOTO_HEIGHT * SCALE;
  const lctx = layer.getContext("2d");
  if (!lctx) return;
  lctx.scale(SCALE, SCALE);
  drawCover(lctx, img, 0, 0, BASE, PHOTO_HEIGHT);
  const fade = lctx.createLinearGradient(0, PHOTO_HEIGHT * 0.45, 0, PHOTO_HEIGHT);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(1, "rgba(0,0,0,1)");
  lctx.globalCompositeOperation = "destination-out";
  lctx.fillStyle = fade;
  lctx.fillRect(0, 0, BASE, PHOTO_HEIGHT);
  ctx.drawImage(layer, 0, 0, BASE, PHOTO_HEIGHT);
}

function drawPill(ctx: CanvasRenderingContext2D, text: string, edgeX: number, align: "left" | "right") {
  ctx.font = `800 10px ${FONT}`;
  const w = ctx.measureText(text).width + 20;
  const x = align === "left" ? edgeX : edgeX - w;
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  roundRect(ctx, x, 16, w, 22, 11);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillText(text, x + 10, 31);
}

function drawTeamAvatar(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement | null,
  teamName: string,
  color: string,
  cx: number,
  cy: number,
  size: number
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
  if (logo) {
    drawCover(ctx, logo, cx - size / 2, cy - size / 2, size, size);
  } else {
    ctx.fillStyle = "#09090b";
    ctx.font = `900 28px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(teamName.replace(/^the /i, "")[0]?.toUpperCase() ?? "", cx, cy + 1);
  }
  ctx.restore();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.stroke();
}

/** Canvas-drawn (not DOM/SVG capture) share card for one team's standing in a team
 * event. Drawn by hand because iOS Safari blanks images in captured DOM; the preview
 * shows this same output, so there is only one layout to maintain. */
export async function renderTeamEventShareCard(opts: TeamEventShareCardOptions): Promise<string> {
  const [photo, logo] = await Promise.all([loadImage(opts.eventImageUrl), loadImage(opts.teamLogoUrl)]);

  const canvas = document.createElement("canvas");
  canvas.width = BASE * SCALE;
  canvas.height = BASE * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  ctx.scale(SCALE, SCALE);

  roundRect(ctx, 0, 0, BASE, BASE, 20);
  ctx.clip();
  paintCardBackground(ctx, BASE, opts.teamColor, opts.bgStyle);
  if (photo) drawFadedPhoto(ctx, photo);

  drawPill(ctx, opts.intervalLabel.toUpperCase(), PAD, "left");
  if (opts.rank !== null) drawPill(ctx, `#${opts.rank} PLACE`, BASE - PAD, "right");

  // Without a photo the team block moves up so the card does not look half empty.
  const top = photo ? 150 : 90;
  const avatarSize = 62;
  drawTeamAvatar(ctx, logo, opts.teamName, opts.teamColor, PAD + avatarSize / 2, top + avatarSize / 2, avatarSize);

  const textX = PAD + avatarSize + 14;
  const textWidth = BASE - PAD - textX;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 8;
  ctx.fillStyle = "#fff";
  ctx.font = `900 24px ${FONT}`;
  fillTruncatedText(ctx, opts.teamName, textX, top + 31, textWidth);
  ctx.fillStyle = "#e4e4e7";
  ctx.font = `600 13px ${FONT}`;
  fillTruncatedText(ctx, opts.eventTitle, textX, top + 51, textWidth);
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;

  const items = [
    { value: formatPoints(opts.totalValue), label: opts.totalValue === 1 ? "POINT" : "POINTS" },
    { value: opts.submissionCount.toLocaleString(), label: opts.submissionCount === 1 ? "SUBMISSION" : "SUBMISSIONS" },
    { value: opts.memberCount.toLocaleString(), label: opts.memberCount === 1 ? "MEMBER" : "MEMBERS" },
  ];
  const gap = 8;
  const cellW = (BASE - PAD * 2 - gap * (items.length - 1)) / items.length;
  const cellY = top + 84;
  ctx.textAlign = "center";
  items.forEach((item, i) => {
    const x = PAD + i * (cellW + gap);
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    roundRect(ctx, x, cellY, cellW, 72, 14);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = `900 26px ${FONT}`;
    fillTruncatedText(ctx, item.value, x + cellW / 2, cellY + 39, cellW - 8);
    ctx.fillStyle = "#d4d4d8";
    ctx.font = `700 9px ${FONT}`;
    ctx.fillText(item.label, x + cellW / 2, cellY + 57);
  });

  ctx.fillStyle = "#fff";
  ctx.font = `900 11px ${FONT}`;
  ctx.fillText("FRONTLINE", BASE / 2, BASE - 18);

  return canvas.toDataURL("image/png");
}
