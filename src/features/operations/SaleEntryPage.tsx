import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  Link,
} from '@mui/material';
import Grid from '@mui/material/Grid2';
import { alpha } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import PersonAddAltRoundedIcon from '@mui/icons-material/PersonAddAltRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import { useGetCustomersQuery, useGetItemsQuery, useGetLatestPricesQuery } from '@/api/mastersApi';
import {
  useCreateSaleMutation,
  useDeleteSaleMutation,
  useGetSalesQuery,
  useGetStockLotsQuery,
  useLazyGetSaleQuery,
  useUpdateSaleMutation,
} from '@/api/operationsApi';
import { useGetCustomerOutstandingQuery } from '@/api/financeApi';
import { useGetOrganizationQuery } from '@/api/adminApi';
import { useAppSelector } from '@/store/hooks';
import CustomerFormDialog from '@/components/masters/CustomerFormDialog';
import { formatCurrency } from '@/utils/format';
import { shareOnWhatsApp } from '@/utils/share';
import { buildInvoiceData, downloadInvoicePdf, printThermalInvoice, type InvoiceData } from '@/utils/invoice';
import PrintMenu, { type PrintTarget } from '@/components/common/PrintMenu';
import ThermalPrintDialog from '@/components/common/ThermalPrintDialog';
import BillTruckButton, { type BillSubmitResult } from '@/components/common/BillTruckButton';
import type { PaymentMode, Sale, StockLot } from '@/types/domain';
import {
  autoWeight,
  computeSaleLine,
  DEFAULT_COMMISSION_PCT,
  DEFAULT_MARKET_FEE_PCT,
  biltyPurchaseRate,
  normalizeRate,
  rateInBasis,
  toInput,
  toNumber,
  unitWeightOf,
  type RateBasis,
} from '@/utils/saleCalc';

interface LineDraft {
  itemId: string;
  lotId: string;
  quantity: string;
  weight: string;
  rate: string;
  /** Dual rate (Commission lots, admin only): actual rate payable to the supplier. */
  supplierRate: string;
  commissionPct: string;
  marketFeePct: string;
  /** Basis the rate was typed in — per kg, or per standard unit (e.g. a 40 kg bag). */
  rateBasis: RateBasis;
  /** Rate exactly as typed, in `rateBasis`. `rate` always holds the normalized ₹/kg. */
  rateInput: string;
  /** Weight was typed by hand — Qty changes must not overwrite it. */
  weightManual: boolean;
}

// The rate basis is a per-device preference (not stored on the sale).
const RATE_BASIS_KEY = 'mandi.sale.rateBasis';
const loadRateBasis = (): RateBasis => {
  try {
    return localStorage.getItem(RATE_BASIS_KEY) === 'unit' ? 'unit' : 'kg';
  } catch {
    return 'kg';
  }
};
const saveRateBasis = (b: RateBasis) => {
  try {
    localStorage.setItem(RATE_BASIS_KEY, b);
  } catch {
    /* ignore */
  }
};
/** Reject negatives / stray signs at the input boundary; keep partial decimals typeable. */
const nonNegative = (v: string) => (v.trim().startsWith('-') ? '' : v);

const emptyLine = (): LineDraft => ({
  itemId: '',
  lotId: '',
  quantity: '',
  weight: '',
  rate: '',
  supplierRate: '',
  commissionPct: String(DEFAULT_COMMISSION_PCT),
  marketFeePct: String(DEFAULT_MARKET_FEE_PCT),
  rateBasis: loadRateBasis(),
  rateInput: '',
  weightManual: false,
});
const today = () => new Date().toISOString().slice(0, 10);

const PAYMENT_MODES: { value: PaymentMode; label: string }[] = [
  { value: 'credit', label: 'Credit' },
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank', label: 'Bank' },
];

/** Line maths live in utils/saleCalc so the preview matches the API to the paisa. */
/** A line without a weight is incomplete — Weight is mandatory — so it previews as ₹0. */
const hasWeight = (l: { weight: string }) => toNumber(l.weight) > 0;

function compute(l: LineDraft, lot?: StockLot) {
  return computeSaleLine({
    quantity: toNumber(l.quantity),
    weight: toNumber(l.weight),
    rate: hasWeight(l) ? toNumber(l.rate) : 0,
    supplierRate: hasWeight(l) ? toNumber(l.supplierRate) : 0,
    // Until a sale rate is typed the line previews as ₹0, not as a loss.
    purchaseRate: hasWeight(l) && toNumber(l.rate) > 0 ? biltyPurchaseRate(lot) : 0,
    commissionPct: toNumber(l.commissionPct),
    marketFeePct: toNumber(l.marketFeePct),
  });
}

export default function SaleEntryPage() {
  const [date, setDate] = useState(today());
  const [customerId, setCustomerId] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('credit');
  // Extra charges billed on top of goods (bhada, palledari…) + what they're for.
  const [otherCharges, setOtherCharges] = useState('');
  const [otherChargesNote, setOtherChargesNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  // Edit mode: when set, the form updates an existing sale instead of creating.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNumber, setEditNumber] = useState('');
  const [linesLocked, setLinesLocked] = useState(false);
  const [lockReason, setLockReason] = useState<string | null>(null);
  // Just-billed sale — drives the "print the invoice now" dialog.
  const [billed, setBilled] = useState<Sale | null>(null);
  const [printAnchor, setPrintAnchor] = useState<null | HTMLElement>(null);

  const { data: items } = useGetItemsQuery();
  const { data: latestPrices } = useGetLatestPricesQuery();
  const { data: customers } = useGetCustomersQuery();
  const { data: org } = useGetOrganizationQuery();
  // While editing, load ALL lots so the sale's already-drawn (possibly closed)
  // lots still appear in the picker; otherwise only lots with stock available.
  const { data: lots } = useGetStockLotsQuery(editingId ? {} : { availableOnly: true });
  const { data: outstanding } = useGetCustomerOutstandingQuery();
  const { data: sales } = useGetSalesQuery();
  const [createSale] = useCreateSaleMutation();
  const [updateSale] = useUpdateSaleMutation();
  // True from Save click until the truck animation finishes; locks the form.
  const [animating, setAnimating] = useState(false);
  // Post-save step (clear form / open invoice / toast), run after the animation.
  const afterSave = useRef<(() => void) | null>(null);
  const [deleteSale, { isLoading: deleting }] = useDeleteSaleMutation();
  const [fetchSale] = useLazyGetSaleQuery();
  const isAdmin = useAppSelector((s) => s.auth.user?.role) === 'org_admin';
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; label: string } | null>(null);

  const pendingMap = useMemo(
    () => new Map((outstanding ?? []).map((r) => [r.customerId, r.balance])),
    [outstanding],
  );

  const activeItems = (items ?? []).filter((i) => i.isActive);
  const activeCustomers = (customers ?? []).filter((c) => c.isActive);
  const customerName = (id: string) => (customers ?? []).find((c) => c.id === id)?.name ?? 'Customer';
  const recentSales = useMemo(() => (sales ?? []).slice(0, 20), [sales]);

  const lotsByItem = useMemo(() => {
    const m = new Map<string, StockLot[]>();
    for (const lot of lots ?? []) {
      if (!m.has(lot.itemId)) m.set(lot.itemId, []);
      m.get(lot.itemId)!.push(lot);
    }
    return m;
  }, [lots]);

  const totals = lines.reduce(
    (acc, l) => {
      const c = compute(l, (lots ?? []).find((x) => x.id === l.lotId));
      acc.gross += c.gross;
      acc.commission += c.commission;
      acc.marketFee += c.marketFee;
      acc.net += c.net;
      acc.margin += c.margin;
      return acc;
    },
    { gross: 0, commission: 0, marketFee: 0, net: 0, margin: 0 },
  );

  const updateLine = (idx: number, patch: Partial<LineDraft>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  /** Standard unit weight for an item (mandi default when not configured). */
  const unitWeightFor = (itemId: string) => unitWeightOf((items ?? []).find((i) => i.id === itemId));

  // Selecting an item auto-fills commission/fee defaults, the first lot,
  // today's selling rate from the Daily Prices board (still editable) and —
  // unless the weight was typed by hand — Weight = Qty × standard unit weight.
  const onSelectItem = (idx: number, itemId: string) => {
    const item = activeItems.find((i) => i.id === itemId);
    const itemLots = lotsByItem.get(itemId) ?? [];
    const todayRate = latestPrices?.find((p) => p.itemId === itemId)?.price;
    const uw = unitWeightOf(item);
    // The auto-selected first lot drives the commission rule: Bilty → 0 / locked.
    const firstLot = itemLots[0];
    const bilty = firstLot ? (firstLot.purchaseType ?? 'bilty') === 'bilty' : false;
    setLines((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      const auto = l.weightManual && l.weight !== '' ? null : autoWeight(toNumber(l.quantity), uw);
      const rate = todayRate !== undefined ? todayRate : toNumber(l.rate);
      return {
        ...l,
        itemId,
        lotId: firstLot?.id ?? '',
        commissionPct: bilty ? '0' : l.commissionPct === '' ? String(DEFAULT_COMMISSION_PCT) : l.commissionPct,
        marketFeePct: bilty ? '0' : l.marketFeePct === '' ? String(DEFAULT_MARKET_FEE_PCT) : l.marketFeePct,
        rate: toInput(rate),
        rateInput: toInput(rateInBasis(rate, l.rateBasis, uw)),
        ...(auto !== null ? { weight: String(auto), weightManual: false } : {}),
      };
    }));
  };

  /**
   * Picking a lot applies the Bilty rule: a Bilty lot forces commission/market
   * fee to 0 (and clears any supplier rate); a Commission lot or "no lot"
   * restores the editable 7% / 0% defaults.
   */
  const onSelectLot = (idx: number, lotId: string) =>
    setLines((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      if (lotId && isBiltyLot(lotId)) {
        return { ...l, lotId, commissionPct: '0', marketFeePct: '0', supplierRate: '' };
      }
      return {
        ...l,
        lotId,
        commissionPct: l.commissionPct === '' || l.commissionPct === '0' ? String(DEFAULT_COMMISSION_PCT) : l.commissionPct,
        marketFeePct: l.marketFeePct === '' ? String(DEFAULT_MARKET_FEE_PCT) : l.marketFeePct,
      };
    }));

  /** Qty drives Weight only while Weight hasn't been typed by hand (a blank weight is fair game). */
  const onQtyChange = (idx: number, value: string) => {
    const quantity = nonNegative(value);
    setLines((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      if ((l.weightManual && l.weight !== '') || !l.itemId) return { ...l, quantity };
      const auto = autoWeight(toNumber(quantity), unitWeightFor(l.itemId));
      // Auto-filled → Qty owns the weight again until the user types one.
      return { ...l, quantity, weight: auto !== null ? String(auto) : '', weightManual: false };
    }));
  };

  /**
   * Typing a weight marks it manual. Clearing it leaves the box EMPTY (so the
   * user can type a fresh value) — it is not snapped back to Qty × unit weight.
   * "use N kg" or a later Qty change restores the auto value.
   */
  const onWeightChange = (idx: number, value: string) => {
    const weight = nonNegative(value);
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, weight, weightManual: true } : l)));
  };

  const resetWeight = (idx: number) =>
    setLines((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      const auto = autoWeight(toNumber(l.quantity), unitWeightFor(l.itemId));
      return { ...l, weight: auto !== null ? String(auto) : '', weightManual: false };
    }));

  /** The typed rate is kept as-is; `rate` is always its ₹/kg equivalent. */
  const onRateInput = (idx: number, value: string) => {
    const rateInput = nonNegative(value);
    setLines((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      const perKg = normalizeRate(toNumber(rateInput), l.rateBasis, unitWeightFor(l.itemId));
      return { ...l, rateInput, rate: rateInput === '' ? '' : String(perKg) };
    }));
  };

  /** Switching basis re-expresses the same ₹/kg in the other unit — the bill doesn't change. */
  const onBasisChange = (idx: number, basis: RateBasis) => {
    saveRateBasis(basis);
    setLines((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      const perKg = toNumber(l.rate);
      return { ...l, rateBasis: basis, rateInput: toInput(rateInBasis(perKg, basis, unitWeightFor(l.itemId))) };
    }));
  };

  const addLine = () => setLines((prev) => [...prev, emptyLine()]);
  const removeLine = (idx: number) =>
    setLines((prev) => (prev.length === 1 ? prev : prev.filter((_, i) => i !== idx)));

  const validLines = lines.filter((l) => l.itemId && hasWeight(l) && Number(l.rate) > 0);
  // Weight (kg) is mandatory: any item line without it blocks the save.
  const missingWeight = lines.some((l) => l.itemId && !hasWeight(l));
  const canSave = Boolean(customerId) && validLines.length > 0 && !missingWeight;
  const selectedPending = customerId ? pendingMap.get(customerId) ?? 0 : 0;
  const saveBlockedReason = !customerId
    ? 'Select a customer to save'
    : missingWeight
      ? 'Enter the weight (kg) for every item to save'
      : validLines.length === 0
        ? 'Add at least one item with weight and rate'
        : undefined;

  // A lot qualifies for the dual rate only when it came from a Commission arrival.
  const lotIsCommission = (lotId: string) =>
    (lots ?? []).find((x) => x.id === lotId)?.purchaseType === 'commission';

  // Bilty (outright purchase): the mandi owns the goods, so it earns the margin,
  // NOT a supplier commission. A line drawn from a Bilty lot has commission and
  // market fee forced to 0 and locked. A missing purchaseType counts as Bilty.
  const isBiltyLot = (lotId: string) => {
    const lot = (lots ?? []).find((x) => x.id === lotId);
    return Boolean(lot) && (lot!.purchaseType ?? 'bilty') === 'bilty';
  };

  const buildLines = () =>
    validLines.map((l) => {
      // Bilty (outright) lots never carry commission / market fee — forced to 0
      // here too, so this holds whatever the field state was.
      const bilty = l.lotId ? isBiltyLot(l.lotId) : false;
      return {
        itemId: l.itemId,
        lotId: l.lotId || undefined,
        quantity: Number(l.quantity) || 0,
        weight: Number(l.weight) || 0,
        rate: Number(l.rate),
        // Supplier rate rides along only for admins on Commission lots — a stale
        // value from a switched lot must never reach the API (it would be rejected).
        ...(isAdmin && Number(l.supplierRate) > 0 && lotIsCommission(l.lotId)
          ? { supplierRate: Number(l.supplierRate) }
          : {}),
        // A blank field means 0 (the item default only pre-fills the input;
        // clearing it = no charge), so the saved sale matches the on-screen figures.
        commissionPct: bilty ? 0 : l.commissionPct === '' ? 0 : Number(l.commissionPct),
        marketFeePct: bilty ? 0 : l.marketFeePct === '' ? 0 : Number(l.marketFeePct),
      };
    });

  const resetForm = () => {
    setEditingId(null);
    setEditNumber('');
    setLinesLocked(false);
    setLockReason(null);
    setDate(today());
    setCustomerId('');
    setPaymentMode('credit');
    setOtherCharges('');
    setOtherChargesNote('');
    setLines([emptyLine()]);
    setError(null);
  };

  const enterEdit = async (id: string) => {
    setError(null);
    try {
      const s = await fetchSale(id).unwrap();
      setEditingId(s.id);
      setEditNumber(s.saleNumber);
      setDate(s.date);
      setCustomerId(s.customerId);
      setPaymentMode(s.paymentMode);
      setOtherCharges(s.otherCharges ? String(s.otherCharges) : '');
      setOtherChargesNote(s.otherChargesNote ?? '');
      setLines(
        s.lines.length
          ? s.lines.map((l) => ({
              itemId: l.itemId,
              lotId: l.lotId ?? '',
              quantity: String(l.quantity),
              weight: String(l.weight),
              rate: String(l.rate),
              supplierRate: l.supplierRate ? String(l.supplierRate) : '',
              commissionPct: String(l.commissionPct),
              marketFeePct: String(l.marketFeePct),
              rateBasis: loadRateBasis(),
              rateInput: toInput(rateInBasis(l.rate, loadRateBasis(), unitWeightFor(l.itemId))),
              // Stored weight is the actual weight — never recompute it from Qty.
              weightManual: true,
            }))
          : [emptyLine()],
      );
      setLinesLocked(Boolean(s.linesLocked));
      setLockReason(s.lockReason ?? null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setError('Could not load this sale for editing.');
    }
  };

  // Deep link from Billing (admin "Edit" on an invoice): /sales?edit=<saleId>.
  // Wait for items so the per-bag rate display uses the right unit weight.
  const [searchParams, setSearchParams] = useSearchParams();
  const editParam = searchParams.get('edit');
  useEffect(() => {
    if (!editParam || !items) return;
    void enterEdit(editParam);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editParam, items]);

  // Once lot data is known (edit mode loads ALL lots, incl. closed ones), force
  // every line drawn from a Bilty lot to 0 commission / 0 market fee, so an
  // existing Bilty sale with a stored commission shows and re-saves as 0.
  useEffect(() => {
    if (!lots) return;
    const biltyIds = new Set(
      lots.filter((lot) => (lot.purchaseType ?? 'bilty') === 'bilty').map((lot) => lot.id),
    );
    setLines((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        if (l.lotId && biltyIds.has(l.lotId) && (l.commissionPct !== '0' || l.marketFeePct !== '0')) {
          changed = true;
          return { ...l, commissionPct: '0', marketFeePct: '0' };
        }
        return l;
      });
      return changed ? next : prev;
    });
  }, [lots]);

  const doDelete = async () => {
    if (!confirmDelete) return;
    try {
      await deleteSale(confirmDelete.id).unwrap();
      setToast(`Sale ${confirmDelete.label} deleted`);
      if (editingId === confirmDelete.id) resetForm();
      setConfirmDelete(null);
    } catch (e) {
      const msg = (e as { data?: { message?: string | string[] } })?.data?.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Could not delete sale.');
      setConfirmDelete(null);
    }
  };

  const itemName = (id: string) => (items ?? []).find((i) => i.id === id)?.name ?? 'Item';

  const invoiceData = (sale: Sale) => {
    const c = (customers ?? []).find((x) => x.id === sale.customerId);
    return buildInvoiceData({
      sale,
      company: {
        name: org?.name ?? 'Mandi ERP',
        address: org?.address,
        gstNumber: org?.gstNumber,
        mobile: org?.mobile,
        email: org?.email,
      },
      customerName: customerName(sale.customerId),
      customerMobile: c?.mobile,
      customerArea: c?.area,
      itemName,
    });
  };

  // Thermal print preview (Bluetooth path) — holds the fully-built document.
  const [thermalDoc, setThermalDoc] = useState<InvoiceData | null>(null);

  /** null = PDF; 'bluetooth' = thermal preview; otherwise the system dialog. */
  const output = (sale: Sale, paper: PrintTarget) => {
    setPrintAnchor(null);
    if (paper === 'bluetooth') setThermalDoc(invoiceData(sale));
    else if (!paper) downloadInvoicePdf(invoiceData(sale));
    else printThermalInvoice(invoiceData(sale), paper);
  };

  /** Buyer-facing WhatsApp summary — gross only, no commission. */
  const invoiceText = (sale: Sale) =>
    [
      `*${org?.name ?? 'Mandi ERP'}*`,
      `Invoice ${sale.saleNumber} · ${sale.date}`,
      `Customer: ${customerName(sale.customerId)}`,
      '',
      ...sale.lines.map((l) => `${itemName(l.itemId)} — ${l.weight}kg @ ₹${l.rate} = ${formatCurrency(l.grossAmount, false)}`),
      ...(sale.otherCharges > 0
        ? [`Other charges${sale.otherChargesNote ? ` (${sale.otherChargesNote})` : ''}: ${formatCurrency(sale.otherCharges, false)}`]
        : []),
      '',
      `*Net Amount: ${formatCurrency(sale.grossAmount + sale.otherCharges, false)}*`,
      `Payment: ${sale.paymentMode.toUpperCase()}`,
    ].join('\n');

  // Called by BillTruckButton. The post-save step is stored in `afterSave` and
  // run from onSaveComplete, so nothing changes on screen mid-animation.
  const save = async (): Promise<BillSubmitResult> => {
    setError(null);
    setAnimating(true);
    try {
      const header = {
        date, customerId, paymentMode,
        otherCharges: Number(otherCharges) || 0,
        otherChargesNote: otherChargesNote.trim() || undefined,
      };
      if (editingId) {
        // Locked → header-only patch (no lines); else full edit.
        const body = linesLocked ? header : { ...header, lines: buildLines() };
        const sale = await updateSale({ id: editingId, body }).unwrap();
        afterSave.current = () => {
          setToast(`Sale ${sale.saleNumber} updated · billed ${formatCurrency(sale.grossAmount + sale.otherCharges, false)}`);
          resetForm();
        };
        return { billNumber: sale.saleNumber };
      } else {
        const sale = await createSale({ ...header, lines: buildLines() }).unwrap();
        afterSave.current = () => {
          setCustomerId('');
          setOtherCharges('');
          setOtherChargesNote('');
          setLines([emptyLine()]);
          // Offer the invoice straight away — no trip to the Billing screen.
          // No toast here: the invoice dialog already names the sale, and a
          // toast would sit over its buttons.
          setBilled(sale);
        };
        return { billNumber: sale.saleNumber };
      }
    } catch (e) {
      const msg = (e as { data?: { message?: string | string[] } })?.data?.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Could not save sale.');
      setAnimating(false);
      return false;
    }
  };

  const onSaveComplete = () => {
    const step = afterSave.current;
    afterSave.current = null;
    setAnimating(false);
    step?.();
  };

  const saleDateLabel = new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <Box sx={{ display: 'flex', alignItems: { lg: 'stretch' }, flexDirection: { xs: 'column', lg: 'row' } }}>
      {/* ---- Entry form (left) ---- */}
      <Stack spacing={2} sx={{ flex: { lg: '0 1 760px' }, width: '100%' }}>
      {/* Locked (inert) while the Save truck animates. */}
      <Stack spacing={2} inert={animating}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography variant="h6" sx={{ fontWeight: 800, flexGrow: 1 }}>
          {editingId ? `Edit Sale ${editNumber}` : 'Daily Sale Entry'}
        </Typography>
        {editingId && (
          <Button size="small" color="inherit" onClick={resetForm}>Cancel edit</Button>
        )}
      </Stack>

      {editingId && linesLocked && (
        <Alert severity="warning">{lockReason ?? 'Items are locked; only header details can be edited.'}</Alert>
      )}

      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <TextField select fullWidth label="Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                {activeCustomers.length === 0 && <MenuItem disabled value="">No customers — add one with “New”</MenuItem>}
                {activeCustomers.map((c) => {
                  const due = pendingMap.get(c.id) ?? 0;
                  return (
                    <MenuItem key={c.id} value={c.id}>
                      <Box sx={{ display: 'flex', alignItems: 'center', width: '100%', gap: 1 }}>
                        <Box sx={{ flexGrow: 1, minWidth: 0 }}>{c.name}{c.area ? ` · ${c.area}` : ''}</Box>
                        {due > 0 && <Chip size="small" color="warning" label={`Due ${formatCurrency(due, false)}`} sx={{ height: 20 }} />}
                      </Box>
                    </MenuItem>
                  );
                })}
              </TextField>
              <Button
                variant="outlined"
                startIcon={<PersonAddAltRoundedIcon />}
                onClick={() => setNewCustomerOpen(true)}
                sx={{ flexShrink: 0, whiteSpace: 'nowrap', height: 56 }}
              >
                New
              </Button>
            </Stack>

            {customerId && (
              <Box sx={(theme) => {
                const col = selectedPending > 0 ? theme.palette.warning.main : theme.palette.success.main;
                return {
                  display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap',
                  p: 1.5, borderRadius: 2, bgcolor: alpha(col, 0.1), border: `1px solid ${alpha(col, 0.35)}`,
                };
              }}>
                <Box sx={{ flexGrow: 1 }}>
                  <Typography variant="caption" color="text.secondary">Current due (outstanding)</Typography>
                  <Typography sx={{ fontWeight: 800, color: selectedPending > 0 ? 'warning.dark' : 'success.dark', lineHeight: 1.1 }}>
                    {formatCurrency(selectedPending, false)}
                  </Typography>
                </Box>
                {totals.gross + (Number(otherCharges) || 0) > 0 && (
                  <Box sx={{ textAlign: 'right' }}>
                    <Typography variant="caption" color="text.secondary">After this sale</Typography>
                    <Typography sx={{ fontWeight: 800, lineHeight: 1.1 }}>{formatCurrency(selectedPending + totals.gross + (Number(otherCharges) || 0), false)}</Typography>
                  </Box>
                )}
              </Box>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
              <TextField select label="Payment" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}>
                {PAYMENT_MODES.map((p) => (
                  <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>
                ))}
              </TextField>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Other charges ₹" type="number" value={otherCharges}
                onChange={(e) => setOtherCharges(e.target.value)}
                inputProps={{ inputMode: 'decimal', min: 0 }}
                helperText="Bhada, palledari… added to the bill"
                sx={{ flex: 1 }}
              />
              <TextField
                label="Charges note (optional)" value={otherChargesNote}
                onChange={(e) => setOtherChargesNote(e.target.value)}
                helperText="Printed on the bill, e.g. “Transport”"
                sx={{ flex: 2 }}
                disabled={!(Number(otherCharges) > 0)}
              />
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      <Stack spacing={1.5}>
        {lines.map((line, idx) => {
          const itemLots = line.itemId ? lotsByItem.get(line.itemId) ?? [] : [];
          const selectedLot = itemLots.find((l) => l.id === line.lotId);
          const c = compute(line, selectedLot);
          const overdraw = selectedLot && Number(line.weight) > selectedLot.weightAvailable + 0.001;
          // Dual rate: admin-only, and only on stock from a Commission arrival.
          const dualRate = isAdmin && selectedLot?.purchaseType === 'commission';
          // Bilty (outright) lot → commission / market fee are 0 and locked.
          const biltyLot = Boolean(selectedLot) && (selectedLot!.purchaseType ?? 'bilty') === 'bilty';
          const uw = line.itemId ? unitWeightFor(line.itemId) : 0;
          const auto = uw > 0 ? autoWeight(toNumber(line.quantity), uw) : null;
          const weightBlank = line.weightManual && line.weight === '';
          const weightMissing = Boolean(line.itemId) && !hasWeight(line);
          const weightOverridden = line.weightManual && auto !== null && (weightBlank || auto !== toNumber(line.weight));
          const perKg = toNumber(line.rate);
          const equivalent = perKg > 0 && uw > 0
            ? line.rateBasis === 'kg'
              ? `≈ ${formatCurrency(rateInBasis(perKg, 'unit', uw), false)} / ${uw} kg`
              : `≈ ${formatCurrency(perKg, false)} / kg`
            : ' ';
          return (
            <Card key={idx}>
              <CardContent sx={{ pb: '12px !important' }}>
                <Stack spacing={1.5}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="subtitle2" sx={{ flexGrow: 1, color: 'text.secondary' }}>Item {idx + 1}</Typography>
                    <Chip size="small" label={`Bill ${formatCurrency(c.gross, false)}`} color="primary" sx={{ fontWeight: 700 }} />
                    <IconButton size="small" onClick={() => removeLine(idx)} disabled={lines.length === 1 || linesLocked}>
                      <DeleteOutlineRoundedIcon fontSize="small" />
                    </IconButton>
                  </Box>

                  <Grid container spacing={1.5}>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField select fullWidth size="small" label="Item" value={line.itemId} disabled={linesLocked} onChange={(e) => onSelectItem(idx, e.target.value)}>
                        {activeItems.map((it) => (
                          <MenuItem key={it.id} value={it.id}>{it.name}</MenuItem>
                        ))}
                      </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        select fullWidth size="small" label="Lot (stock)"
                        value={line.lotId}
                        onChange={(e) => onSelectLot(idx, e.target.value)}
                        disabled={!line.itemId || linesLocked}
                        helperText={selectedLot ? `${selectedLot.weightAvailable} kg available @ ${formatCurrency(selectedLot.rate, false)}` : 'No lot linked'}
                      >
                        <MenuItem value="">No specific lot</MenuItem>
                        {itemLots.map((lot) => (
                          <MenuItem key={lot.id} value={lot.id}>{lot.lotNumber} · {lot.weightAvailable}kg</MenuItem>
                        ))}
                      </TextField>
                    </Grid>
                    <Grid size={4}>
                      <TextField
                        fullWidth size="small" label="Qty" type="number"
                        value={line.quantity}
                        disabled={linesLocked}
                        onChange={(e) => onQtyChange(idx, e.target.value)}
                        inputProps={{ inputMode: 'decimal', min: 0, step: 'any' }}
                        helperText={uw > 0 ? `× ${uw} kg` : ' '}
                      />
                    </Grid>
                    <Grid size={4}>
                      <TextField
                        fullWidth size="small" label="Weight (kg)" type="number" required
                        value={line.weight}
                        disabled={linesLocked}
                        onChange={(e) => onWeightChange(idx, e.target.value)}
                        error={overdraw || weightMissing}
                        helperText={
                          overdraw
                            ? 'Exceeds stock'
                            : weightOverridden
                              ? (
                                <span>
                                  {weightMissing ? 'Weight is required' : 'Manual'} ·{' '}
                                  <Link component="button" type="button" underline="hover" onClick={() => resetWeight(idx)} sx={{ fontSize: 'inherit', verticalAlign: 'baseline' }}>
                                    use {auto} kg
                                  </Link>
                                </span>
                              )
                              : weightMissing
                                ? 'Weight is required'
                                : auto !== null && !line.weightManual
                                  ? 'Auto from Qty'
                                  : ' '
                        }
                        inputProps={{ inputMode: 'decimal', min: 0, step: 'any' }}
                      />
                    </Grid>
                    <Grid size={4}>
                      <TextField
                        fullWidth size="small" type="number"
                        label={`${dualRate ? 'Customer rate' : 'Rate'} ₹/${line.rateBasis === 'kg' || !(uw > 0) ? 'kg' : `${uw} kg`}`}
                        value={line.rateInput}
                        disabled={linesLocked}
                        onChange={(e) => onRateInput(idx, e.target.value)}
                        inputProps={{ inputMode: 'decimal', min: 0, step: 'any' }}
                        helperText={equivalent}
                        FormHelperTextProps={{ sx: { whiteSpace: 'nowrap', mx: 0.5 } }}
                      />
                    </Grid>
                    {dualRate && (
                      <Grid size={12}>
                        <TextField
                          fullWidth size="small" type="number"
                          label="Supplier rate ₹/kg (confidential)"
                          value={line.supplierRate}
                          disabled={linesLocked}
                          onChange={(e) => updateLine(idx, { supplierRate: e.target.value })}
                          inputProps={{ inputMode: 'decimal' }}
                          color="warning" focused={Number(line.supplierRate) > 0}
                          helperText={
                            Number(line.supplierRate) > 0
                              ? `Supplier settles at this rate · your margin ${formatCurrency(c.margin, false)}`
                              : 'Commission lot — leave blank to settle at the customer rate'
                          }
                        />
                      </Grid>
                    )}
                    <Grid size={12}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Typography variant="caption" color="text.secondary">Rate basis</Typography>
                        <ToggleButtonGroup
                          size="small" exclusive color="primary"
                          value={line.rateBasis}
                          disabled={linesLocked}
                          onChange={(_, v: RateBasis | null) => { if (v) onBasisChange(idx, v); }}
                          sx={{ '& .MuiToggleButton-root': { py: 0.25, px: 1.25, textTransform: 'none', fontSize: 13, lineHeight: 1.6 } }}
                        >
                          <ToggleButton value="kg">Per kg</ToggleButton>
                          <ToggleButton value="unit">Per {uw > 0 ? uw : 40} kg</ToggleButton>
                        </ToggleButtonGroup>
                        {perKg > 0 && uw > 0 && (
                          <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                            {formatCurrency(perKg, false)}/kg · {formatCurrency(rateInBasis(perKg, 'unit', uw), false)}/{uw} kg
                          </Typography>
                        )}
                      </Box>
                    </Grid>
                    <Grid size={6}>
                      <TextField fullWidth size="small" label="Commission %" type="number" value={line.commissionPct} disabled={linesLocked || biltyLot} onChange={(e) => updateLine(idx, { commissionPct: e.target.value })} inputProps={{ inputMode: 'decimal' }} helperText={biltyLot ? 'Bilty — no commission' : ' '} />
                    </Grid>
                    <Grid size={6}>
                      <TextField fullWidth size="small" label="Market fee %" type="number" value={line.marketFeePct} disabled={linesLocked || biltyLot} onChange={(e) => updateLine(idx, { marketFeePct: e.target.value })} inputProps={{ inputMode: 'decimal' }} helperText={biltyLot ? 'Bilty — no market fee' : ' '} />
                    </Grid>
                  </Grid>

                  <Stack direction="row" spacing={2} sx={{ color: 'text.secondary' }}>
                    <Typography variant="caption">Comm {formatCurrency(c.commission, false)}</Typography>
                    <Typography variant="caption">Fee {formatCurrency(c.marketFee, false)}</Typography>
                    <Typography variant="caption" sx={{ ml: 'auto', fontWeight: 700, color: 'success.main' }}>
                      Supplier net {formatCurrency(c.net, false)}
                    </Typography>
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          );
        })}
        <Button startIcon={<AddRoundedIcon />} onClick={addLine} variant="outlined" disabled={linesLocked}>
          Add another item
        </Button>
      </Stack>
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}

      {/* Raise above the fixed mobile bottom-nav (56px + safe area) so the Save
          bar isn't overlapped; sits at 8px on desktop where there's no nav. */}
      <Card sx={{ position: 'sticky', bottom: { xs: 'calc(56px + env(safe-area-inset-bottom) + 8px)', md: 8 }, zIndex: 2 }}>
        <CardContent>
          <Grid container spacing={1} sx={{ mb: 1.5 }}>
            <Total label="Customer bill" value={totals.gross + (Number(otherCharges) || 0)} bold />
            {Number(otherCharges) > 0 && <Total label="Other charges" value={Number(otherCharges)} />}
            <Total label="Commission" value={totals.commission} />
            <Total label="Market fee" value={totals.marketFee} />
            <Total label="Supplier net" value={totals.net} color="success.main" />
            {isAdmin && Math.abs(totals.margin) > 0.001 && (
              <Total label="Your margin" value={totals.margin} color="warning.main" />
            )}
          </Grid>
          <BillTruckButton
            fullWidth
            billType="sale"
            amount={formatCurrency(totals.gross + (Number(otherCharges) || 0), false)}
            label={editingId ? 'Update Sale Bill' : 'Save Sale Bill'}
            title={editingId ? 'Sale Bill Updated' : 'Sale Bill Saved'}
            billNumber={editingId ? editNumber : undefined}
            subtext={`${customerName(customerId)} · ${saleDateLabel}`}
            onSubmit={save}
            disabled={!canSave}
            disabledReason={saveBlockedReason}
            onComplete={onSaveComplete}
            resetAfterMs={300}
          />
          {missingWeight && (
            <Typography variant="caption" color="error" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
              Enter the weight (kg) for every item to save.
            </Typography>
          )}
        </CardContent>
      </Card>

      </Stack>

      {/* ---- Divider between form and recent activity ---- */}
      <Divider orientation="vertical" flexItem sx={{ ml: { lg: 'auto' }, mr: { lg: 3 }, display: { xs: 'none', lg: 'block' } }} />

      {/* ---- Recent sales (far right) — tap one for its invoice (print/PDF/share),
              or Edit to load it into the form. ---- */}
      <Box inert={animating} sx={{ width: { xs: '100%', lg: 360 }, flexShrink: 0, mt: { xs: 2, lg: 0 } }}>
        <Box sx={{ position: { lg: 'sticky' }, top: { lg: 16 } }}>
          <Card variant="outlined">
            <CardContent sx={{ pb: '8px !important' }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <HistoryRoundedIcon color="primary" fontSize="small" />
                <Typography variant="subtitle1" sx={{ fontWeight: 800, flexGrow: 1 }}>Recent sales</Typography>
                <Chip size="small" label={(sales ?? []).length} />
              </Stack>
              <Link
                component={RouterLink}
                to="/all-sales"
                underline="hover"
                sx={{ display: 'block', mb: 1, fontWeight: 700, fontSize: 13 }}
              >
                View all sales →
              </Link>
              {recentSales.length === 0 ? (
                <Typography color="text.secondary" variant="body2" sx={{ py: 3, textAlign: 'center' }}>
                  No sales yet. Saved sales show here.
                </Typography>
              ) : (
                /* Flex column with a capped height, so children must be pinned with
                   flexShrink:0 — otherwise they squash together instead of scrolling. */
                <Stack
                  spacing={1}
                  sx={{
                    maxHeight: { lg: 'calc(100dvh - 220px)' },
                    overflowY: { lg: 'auto' },
                    pr: { lg: 0.5 },
                    '& > *': { flexShrink: 0 },
                  }}
                >
                  {recentSales.map((s) => (
                    <Card key={s.id} variant="outlined">
                      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ p: 0.75 }}>
                        {/* Tap the sale itself to open its invoice (print / PDF / WhatsApp). */}
                        <Box
                          onClick={() => setBilled(s)}
                          sx={{
                            display: 'flex', alignItems: 'center', gap: 1, flexGrow: 1, minWidth: 0,
                            cursor: 'pointer', borderRadius: 1, p: 0.5,
                            '&:hover': { bgcolor: 'action.hover' },
                          }}
                        >
                          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                            <Typography sx={{ fontWeight: 700 }} noWrap>{customerName(s.customerId)}</Typography>
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                              {s.saleNumber} · {s.date} · {s.lines.length} item(s)
                            </Typography>
                          </Box>
                          <Typography sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{formatCurrency(s.grossAmount)}</Typography>
                          <PrintRoundedIcon fontSize="small" color="action" sx={{ flexShrink: 0 }} />
                        </Box>
                        <IconButton
                          size="small"
                          onClick={() => enterEdit(s.id)}
                          disabled={editingId === s.id}
                          aria-label={`Edit ${s.saleNumber}`}
                        >
                          <EditRoundedIcon fontSize="small" />
                        </IconButton>
                        {isAdmin && (
                          <IconButton size="small" color="error" onClick={() => setConfirmDelete({ id: s.id, label: s.saleNumber })}>
                            <DeleteOutlineRoundedIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                    </Card>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Box>
      </Box>

      <Dialog open={Boolean(confirmDelete)} onClose={() => setConfirmDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Delete sale {confirmDelete?.label}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            This permanently deletes the sale bill and returns its stock to the lots it was sold from. This cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete} disabled={deleting}>
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Invoice — opens right after billing a sale, and when tapping an existing
          one in Recent sales. */}
      <Dialog open={Boolean(billed)} onClose={() => setBilled(null)} fullWidth maxWidth="xs">
        {billed && (
          <>
            <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
              <ReceiptLongRoundedIcon color="success" />
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                Invoice {billed.saleNumber}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 400 }}>
                  {customerName(billed.customerId)} · {billed.date}
                </Typography>
              </Box>
            </DialogTitle>
            <DialogContent dividers>
              <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                <Typography variant="body2" color="text.secondary">Net Amount</Typography>
                <Typography variant="h6" sx={{ fontWeight: 800 }}>
                  {formatCurrency(billed.grossAmount + (billed.otherCharges ?? 0), false)}
                </Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {billed.lines.length} item(s) · {billed.paymentMode.toUpperCase()}
                {(billed.otherCharges ?? 0) > 0 && ` · incl. ${formatCurrency(billed.otherCharges, false)} other charges${billed.otherChargesNote ? ` (${billed.otherChargesNote})` : ''}`}
              </Typography>
            </DialogContent>
            <DialogActions sx={{ p: 2, gap: 1 }}>
              <Button color="inherit" onClick={() => setBilled(null)}>Close</Button>
              <Button
                startIcon={<PrintRoundedIcon />}
                endIcon={<ExpandMoreRoundedIcon />}
                onClick={(e) => setPrintAnchor(e.currentTarget)}
              >
                Print / PDF
              </Button>
              <PrintMenu
                anchorEl={printAnchor}
                onClose={() => setPrintAnchor(null)}
                onPick={(paper) => output(billed, paper)}
              />
              <ThermalPrintDialog doc={thermalDoc} onClose={() => setThermalDoc(null)} />
              <Button
                variant="contained"
                color="success"
                startIcon={<WhatsAppIcon />}
                onClick={() => shareOnWhatsApp(invoiceText(billed), (customers ?? []).find((c) => c.id === billed.customerId)?.mobile)}
              >
                WhatsApp
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      <CustomerFormDialog
        open={newCustomerOpen}
        onClose={() => setNewCustomerOpen(false)}
        onSaved={(c) => {
          setCustomerId(c.id);
          setToast(`Customer ${c.name} added`);
        }}
      />

      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={4000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="success" onClose={() => setToast(null)} sx={{ width: '100%' }}>
          {toast}
        </Alert>
      </Snackbar>
    </Box>
  );
}

function Total({
  label,
  value,
  bold,
  color,
}: {
  label: string;
  value: number;
  bold?: boolean;
  color?: string;
}) {
  return (
    <Grid size={6}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: bold ? 800 : 700, color }}>
        {formatCurrency(value, false)}
      </Typography>
    </Grid>
  );
}
