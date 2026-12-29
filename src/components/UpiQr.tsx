import qrcode from "qrcode-generator";
import { useMemo } from "react";

// UPI payment link (any UPI app can scan it). Amount is optional.
export function upiLink(upiId: string, payee: string, amount?: number, note?: string) {
  const p = new URLSearchParams({ pa: upiId, pn: payee || upiId, cu: "INR" });
  if (amount && amount > 0) p.set("am", amount.toFixed(2));
  if (note) p.set("tn", note.slice(0, 80));
  return `upi://pay?${p.toString().replace(/\+/g, "%20")}`;
}

// A QR code drawn as an inline SVG, so it prints sharply and needs no network.
export function UpiQr({ upiId, payee, amount, note, size = 128 }: { upiId: string; payee: string; amount?: number; note?: string; size?: number }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(upiLink(upiId, payee, amount, note));
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [upiId, payee, amount, note]);
  return <div style={{ width: size, height: size }} className="[&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}
