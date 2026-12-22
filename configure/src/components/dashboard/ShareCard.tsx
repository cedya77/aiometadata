// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Download, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { CARD_HEIGHT, CARD_WIDTH, type ShareCard } from "./shareCanvas";
import { cx, SHARE_GLASS_BUTTON, SHARE_SOLID_BUTTON } from "./titleHelpers";

/** The card, any choices about it, and the buttons that share or save it. */
export function ShareCardBody({ card, alt, shareTitle, busy = false, full = false, children }: { card: ShareCard | null; alt: string; shareTitle: string; busy?: boolean; full?: boolean; children?: React.ReactNode }) {
  const canShare = !!card && typeof navigator.canShare === "function" && navigator.canShare({ files: [card.file] });
  const save = () => {
    if (!card) return;
    const link = document.createElement("a");
    link.href = card.url;
    link.download = card.file.name;
    link.click();
  };
  const share = async () => {
    if (!card) return;
    try {
      await navigator.share({ files: [card.file], title: shareTitle });
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") toast.error("Could not open the share sheet");
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="relative mx-auto overflow-hidden rounded-xl bg-white/[0.04]" style={{ aspectRatio: `${CARD_WIDTH} / ${CARD_HEIGHT}`, width: `min(100%, 400px, calc((100dvh - 20rem) * ${CARD_WIDTH / CARD_HEIGHT}))` }}>
        {card && <img src={card.url} alt={alt} className={cx("h-full w-full transition-opacity", busy && "opacity-60")} />}
        {(busy || !card) && <span className="absolute inset-0 flex items-center justify-center"><Loader2 className="size-6 animate-spin text-muted-foreground" /></span>}
      </div>
      {children}
      <div className={cx("flex gap-2", full ? "w-full [&>*]:flex-1" : "justify-end")}>
        {canShare && <button type="button" onClick={() => void share()} disabled={busy} className={SHARE_GLASS_BUTTON}><Share2 className="size-4" /> Share</button>}
        <button type="button" onClick={save} disabled={!card || busy} className={SHARE_SOLID_BUTTON}><Download className="size-4" /> Save image</button>
      </div>
    </div>
  );
}
