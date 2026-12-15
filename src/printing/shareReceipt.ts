import type { InvoiceData } from '@/utils/invoice';
import { dotsForWidth, layoutInvoice } from './layout';
import { renderReceiptCanvas } from './raster';
import { paperWidthMm, type ThermalSettings } from './settings';
import { effectiveCols } from './printReceipt';

/**
 * iPhone / iPad route. Every iOS browser (Safari, Chrome, Edge…) runs on
 * WebKit, which has NO Web Bluetooth — so we cannot talk to the printer
 * directly. Instead we render the receipt as a PNG at the printer's exact dot
 * width and hand it to the iOS share sheet, where the user picks their
 * thermal printer's companion app (or AirPrint / Files / WhatsApp).
 */

export { isIOS } from './platform';

/** Render the receipt to a PNG File (same layout engine as the BLE print). */
export async function buildReceiptImageFile(doc: InvoiceData, s: ThermalSettings): Promise<File> {
  const cols = effectiveCols(s);
  const lines = layoutInvoice(doc, cols);
  const canvas = renderReceiptCanvas(lines, dotsForWidth(paperWidthMm(s)), cols);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not render the receipt image.'))), 'image/png'),
  );
  const name = `receipt-${(doc.invoiceNo || 'bill').replace(/[^\w-]+/g, '_')}.png`;
  return new File([blob], name, { type: 'image/png' });
}

export type ShareOutcome = 'shared' | 'cancelled' | 'downloaded';

/**
 * Open the share sheet with the receipt image. MUST be called synchronously
 * from a tap handler with a pre-built File — iOS rejects share() once the
 * user gesture has been spent on async work.
 */
export async function shareReceiptImage(file: File): Promise<ShareOutcome> {
  const data = { files: [file], title: file.name };
  if (typeof navigator.share === 'function' && navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return 'cancelled';
      // Fall through to download on any other share failure.
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
