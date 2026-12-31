import { useMemo, useState } from 'react';
import { useGetSalesQuery, useGetStockLotsQuery } from '@/api/operationsApi';
import { useAppSelector } from '@/store/hooks';
import { supplierSide } from '@/utils/saleCalc';
import { useLookups } from '@/utils/useLookups';
import {
  DateRangeFilter, FilterSelect, ReportShell, inRange, useMonthRange,
  type ReportColumn, type ReportRow,
} from '../shared';
import { PURCHASE_TYPE_OPTIONS, purchaseTypeLabel } from './PurchaseReports';
import LotFilter, { lotsFromIds, useLotFilter } from '@/components/common/LotFilter';

export function SalesRegisterReport() {
  const { data: sales, isLoading } = useGetSalesQuery({ all: true });
  const { customers, customerName } = useLookups();
  const { from, to, setFrom, setTo } = useMonthRange();
  const [customerId, setCustomerId] = useState('');
  const [mode, setMode] = useState('');

  // Customer-facing register: the buyer is billed the gross, so Net Amount is
  // the gross with nothing deducted. Commission / market fee are supplier-side
  // deductions and are never shown here (see the Supplier-wise Sales report).
  const columns: ReportColumn[] = [
    { key: 'date', label: 'Date' },
    { key: 'no', label: 'Invoice' },
    { key: 'customer', label: 'Customer' },
    { key: 'mode', label: 'Mode' },
    { key: 'net', label: 'Net Amount', currency: true, total: true },
  ];

  const rows: ReportRow[] = useMemo(() => (sales ?? [])
    .filter((s) => inRange(s.date, from, to)
      && (!customerId || s.customerId === customerId)
      && (!mode || s.paymentMode === mode))
    .map((s) => ({
      date: s.date, no: s.saleNumber, customer: customerName(s.customerId), mode: s.paymentMode,
      net: s.grossAmount,
    })), [sales, from, to, customerId, mode, customerName]);

  return (
    <ReportShell
      title="Sales Register" description="All sales (invoices) with the amount billed to each customer."
      meta={`${from} to ${to}`} columns={columns} rows={rows} loading={isLoading}
      filters={<>
        <DateRangeFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <FilterSelect label="Customer" value={customerId} onChange={setCustomerId} options={customers.map((c) => ({ value: c.id, label: c.name }))} />
        <FilterSelect label="Payment mode" value={mode} onChange={setMode} options={PAYMENT_MODE_OPTIONS} />
      </>}
    />
  );
}

const PAYMENT_MODE_OPTIONS = [
  { value: 'cash', label: 'Cash' },
  { value: 'credit', label: 'Credit' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank', label: 'Bank' },
];

export function SaleItemRegisterReport() {
  const { data: sales, isLoading } = useGetSalesQuery({ all: true });
  const { data: lots } = useGetStockLotsQuery();
  const { items, customers, itemName, customerName } = useLookups();
  const { from, to, setFrom, setTo } = useMonthRange();
  const [customerId, setCustomerId] = useState('');
  const [itemId, setItemId] = useState('');

  const lotById = useMemo(() => new Map((lots ?? []).map((l) => [l.id, l])), [lots]);
  const lotNumber = (id: string | null) => (id ? lotById.get(id)?.lotNumber ?? '—' : '—');

  // Customer-facing line register — same rule as the Sales Register: the buyer
  // is billed the gross, so no commission / market fee is shown here.
  const columns: ReportColumn[] = [
    { key: 'date', label: 'Date' },
    { key: 'no', label: 'Invoice' },
    { key: 'customer', label: 'Customer' },
    { key: 'item', label: 'Item' },
    { key: 'lot', label: 'Lot No.' },
    { key: 'qty', label: 'Qty', numeric: true, total: true },
    { key: 'weight', label: 'Weight (kg)', numeric: true, total: true },
    { key: 'rate', label: 'Rate', currency: true },
    { key: 'net', label: 'Net Amount', currency: true, total: true },
  ];

  // Lines matching every filter except Lot No. — the lot dropdown offers only
  // lots present here, so Date / Customer / Item cascade into it.
  const preRows = useMemo(() => (sales ?? [])
    .filter((s) => inRange(s.date, from, to) && (!customerId || s.customerId === customerId))
    .flatMap((s) =>
      (s.lines ?? [])
        .filter((l) => !itemId || l.itemId === itemId)
        .map((l) => ({
          lotId: l.lotId,
          row: {
            date: s.date, no: s.saleNumber, customer: customerName(s.customerId),
            item: itemName(l.itemId), lot: lotNumber(l.lotId),
            qty: l.quantity, weight: l.weight, rate: l.rate,
            net: l.grossAmount,
          } as ReportRow,
        })),
    ), [sales, from, to, customerId, itemId, customerName, itemName, lotById]); // eslint-disable-line react-hooks/exhaustive-deps
  const lotOptions = useMemo(() => lotsFromIds(preRows.map((r) => r.lotId), lotById), [preRows, lotById]);
  const { lotId, setLotId, options: lotChoices } = useLotFilter(lotOptions);
  const rows: ReportRow[] = useMemo(
    () => preRows.filter((r) => !lotId || r.lotId === lotId).map((r) => r.row),
    [preRows, lotId],
  );

  return (
    <ReportShell
      title="Sale Item Register" description="Every item line sold — with lot, quantity, rate and value."
      meta={`${from} to ${to}${lotId ? ` · lot ${lotById.get(lotId)?.lotNumber}` : ''}`} columns={columns} rows={rows} loading={isLoading}
      lotColumnKey="lot"
      filters={<>
        <DateRangeFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <FilterSelect label="Customer" value={customerId} onChange={setCustomerId} options={customers.map((c) => ({ value: c.id, label: c.name }))} />
        <FilterSelect label="Item" value={itemId} onChange={setItemId} options={items.map((i) => ({ value: i.id, label: i.name }))} />
        <LotFilter value={lotId} onChange={setLotId} options={lotChoices} />
      </>}
    />
  );
}

export function SupplierSaleRegisterReport() {
  const { data: sales, isLoading } = useGetSalesQuery({ all: true });
  const { data: lots } = useGetStockLotsQuery();
  const { items, suppliers, itemName, supplierName, customerName } = useLookups();
  const { from, to, setFrom, setTo } = useMonthRange();
  const [supplierId, setSupplierId] = useState('');
  const [itemId, setItemId] = useState('');
  const [purchaseType, setPurchaseType] = useState('');
  // Dual-rate columns (supplier rate + margin) are confidential — admin only.
  const isAdmin = useAppSelector((s) => s.auth.user?.role) === 'org_admin';

  const lotById = useMemo(() => new Map((lots ?? []).map((l) => [l.id, l])), [lots]);

  const columns: ReportColumn[] = [
    { key: 'date', label: 'Date' },
    { key: 'no', label: 'Invoice' },
    { key: 'customer', label: 'Customer' },
    { key: 'supplier', label: 'Supplier' },
    { key: 'item', label: 'Item' },
    { key: 'lot', label: 'Lot No.' },
    { key: 'type', label: 'Purchase Type' },
    { key: 'qty', label: 'Qty', numeric: true, total: true },
    { key: 'weight', label: 'Weight (kg)', numeric: true, total: true },
    { key: 'rate', label: 'Cust. Rate', currency: true },
    ...(isAdmin
      ? [
          { key: 'suppRate', label: 'Supp. Rate', currency: true },
          { key: 'margin', label: 'Margin', currency: true, total: true },
        ]
      : []),
    { key: 'gross', label: 'Gross (billed)', currency: true, total: true },
    { key: 'commission', label: 'Commission', currency: true, total: true },
    { key: 'fee', label: 'Market Fee', currency: true, total: true },
    { key: 'net', label: 'Net payable', currency: true, total: true },
  ];

  // Only lot-linked sale lines are attributable to a supplier (via the lot).
  // Everything except the Lot No. filter is applied here; the lot dropdown then
  // offers exactly the lots that survive (Supplier / Item / Type / Date cascade).
  const preRows = useMemo(() => (sales ?? [])
    .filter((s) => inRange(s.date, from, to))
    .flatMap((s) =>
      (s.lines ?? [])
        .map((l) => ({ line: l, lot: l.lotId ? lotById.get(l.lotId) : undefined }))
        .filter(({ lot }) => lot && (!supplierId || lot.supplierId === supplierId))
        .filter(({ line }) => !itemId || line.itemId === itemId)
        .filter(({ lot }) => !purchaseType || (lot!.purchaseType ?? 'bilty') === purchaseType)
        .map(({ line, lot }) => ({ line, lot, supp: supplierSide(line, lot) }))
        .map(({ line, lot, supp }) => ({
          lotId: lot!.id,
          row: {
            date: s.date, no: s.saleNumber, customer: customerName(s.customerId),
            supplier: supplierName(lot!.supplierId),
            item: itemName(line.itemId), lot: lot!.lotNumber,
            type: purchaseTypeLabel(lot!.purchaseType),
            qty: line.quantity, weight: line.weight, rate: line.rate,
            ...(isAdmin ? { suppRate: supp.rate, margin: supp.margin } : {}),
            gross: line.grossAmount, commission: supp.commission, fee: supp.marketFee, net: supp.net,
          } as ReportRow,
        })),
    ), [sales, lotById, from, to, supplierId, itemId, purchaseType, isAdmin, supplierName, itemName, customerName]);
  const lotOptions = useMemo(() => lotsFromIds(preRows.map((r) => r.lotId), lotById), [preRows, lotById]);
  const { lotId, setLotId, options: lotChoices } = useLotFilter(lotOptions);
  const rows: ReportRow[] = useMemo(
    () => preRows.filter((r) => !lotId || r.lotId === lotId).map((r) => r.row),
    [preRows, lotId],
  );

  return (
    <ReportShell
      title="Supplier-wise Sales" description="Sold-lot lines attributed to each supplier, with net payable."
      meta={`${from} to ${to}${lotId ? ` · lot ${lotById.get(lotId)?.lotNumber}` : ''}`} columns={columns} rows={rows} loading={isLoading}
      lotColumnKey="lot"
      filters={<>
        <DateRangeFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <FilterSelect label="Supplier" value={supplierId} onChange={setSupplierId} options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
        <FilterSelect label="Purchase type" value={purchaseType} onChange={setPurchaseType} options={PURCHASE_TYPE_OPTIONS} />
        <FilterSelect label="Item" value={itemId} onChange={setItemId} options={items.map((i) => ({ value: i.id, label: i.name }))} />
        <LotFilter value={lotId} onChange={setLotId} options={lotChoices} />
      </>}
    />
  );
}

export function ItemWiseSalesReport() {
  const { data: sales, isLoading } = useGetSalesQuery({ all: true });
  const { data: lots, isLoading: lotsLoading } = useGetStockLotsQuery();
  const { items, itemName } = useLookups();
  const { from, to, setFrom, setTo } = useMonthRange();
  const [itemId, setItemId] = useState('');

  const lotById = useMemo(() => new Map((lots ?? []).map((l) => [l.id, l])), [lots]);

  const columns: ReportColumn[] = [
    { key: 'item', label: 'Item' },
    { key: 'qty', label: 'Qty', numeric: true, total: true },
    { key: 'weight', label: 'Weight (kg)', numeric: true, total: true },
    { key: 'gross', label: 'Gross', currency: true, total: true },
    { key: 'commission', label: 'Commission', currency: true, total: true },
    { key: 'net', label: 'Supplier net', currency: true, total: true },
  ];

  const rows: ReportRow[] = useMemo(() => {
    const agg = new Map<string, { qty: number; weight: number; gross: number; commission: number; net: number }>();
    for (const s of sales ?? []) {
      if (!inRange(s.date, from, to)) continue;
      for (const l of s.lines ?? []) {
        if (itemId && l.itemId !== itemId) continue;
        const cur = agg.get(l.itemId) ?? { qty: 0, weight: 0, gross: 0, commission: 0, net: 0 };
        cur.qty += l.quantity; cur.weight += l.weight; cur.gross += l.grossAmount;
        // Bilty lots: purchase value and no commission, as settlements do.
        const supp = supplierSide(l, l.lotId ? lotById.get(l.lotId) : undefined);
        cur.commission += supp.commission; cur.net += supp.net;
        agg.set(l.itemId, cur);
      }
    }
    return [...agg.entries()]
      .map(([id, v]) => ({ item: itemName(id), ...v }))
      .sort((a, b) => b.gross - a.gross);
  }, [sales, lotById, from, to, itemId, itemName]);

  return (
    <ReportShell
      title="Item-wise Sales" description="Quantity, weight and value sold per item."
      meta={`${from} to ${to}`} columns={columns} rows={rows} loading={isLoading || lotsLoading}
      filters={<>
        <DateRangeFilter from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <FilterSelect label="Item" value={itemId} onChange={setItemId} options={items.map((i) => ({ value: i.id, label: i.name }))} />
      </>}
    />
  );
}
