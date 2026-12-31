import { useMemo, useState } from 'react';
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
  ListSubheader,
  MenuItem,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import {
  useCreateSupplierBillMutation,
  useCreateSupplierPaymentMutation,
  useDeleteBillPaymentMutation,
  useDeleteSupplierBillMutation,
  useGetBillPaymentsQuery,
  useGetSupplierBillsQuery,
  usePreviewSupplierBillMutation,
  useUpdateSupplierBillMutation,
} from '@/api/financeApi';
import { useAppSelector } from '@/store/hooks';
import { useGetStockLotsQuery } from '@/api/operationsApi';
import { useLookups } from '@/utils/useLookups';
import { formatCurrency, formatNumber } from '@/utils/format';
import type { PaymentMode } from '@/types/domain';
import type { SupplierBill, SupplierBillPreview, SupplierPayment } from '@/types/finance';

const errorText = (e: unknown, fallback: string) => {
  const msg = (e as { data?: { message?: string | string[] } })?.data?.message;
  return Array.isArray(msg) ? msg.join(', ') : msg ?? fallback;
};
const today = () => new Date().toISOString().slice(0, 10);
const monthAgo = () => {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
};

export default function SettlementsPage() {
  const { suppliers, supplierName, itemName } = useLookups();
  const { data: bills } = useGetSupplierBillsQuery();
  const { data: lots } = useGetStockLotsQuery({});
  const [preview, { isLoading: previewing }] = usePreviewSupplierBillMutation();
  const [createBill, { isLoading: creating }] = useCreateSupplierBillMutation();
  const [createPayment, { isLoading: paying }] = useCreateSupplierPaymentMutation();

  const [supplierId, setSupplierId] = useState('');
  // Settlement scope: '' = everything; 'item:<id>' = one item's lots; 'lot:<id>' = a single lot.
  const [scope, setScope] = useState('');
  const [fromDate, setFromDate] = useState(monthAgo());
  const [toDate, setToDate] = useState(today());
  const [previewData, setPreviewData] = useState<SupplierBillPreview | null>(null);
  const [labour, setLabour] = useState('0');
  const [crate, setCrate] = useState('0');
  const [other, setOther] = useState('0');
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<SupplierBill | null>(null);
  const [payBill, setPayBill] = useState<SupplierBill | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('cash');

  // Correcting/reversing a settlement is admin only — as on the API.
  const isAdmin = useAppSelector((s) => s.auth.user?.role) === 'org_admin';
  const [updateBill, { isLoading: updating }] = useUpdateSupplierBillMutation();
  const [deleteBill, { isLoading: deleting }] = useDeleteSupplierBillMutation();
  const [deletePayment, { isLoading: deletingPayment }] = useDeleteBillPaymentMutation();
  const [editBill, setEditBill] = useState<SupplierBill | null>(null);
  const [form, setForm] = useState({ date: '', labour: '', crate: '', other: '', notes: '' });
  const [confirmDelete, setConfirmDelete] = useState<SupplierBill | null>(null);
  const [confirmPayment, setConfirmPayment] = useState<{ bill: SupplierBill; payment: SupplierPayment } | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const activeBill = detail ?? editBill;
  const { currentData: billPayments, isError: paymentsFailed } = useGetBillPaymentsQuery(activeBill?.id ?? '', { skip: !activeBill });
  // Amounts are locked while a payment exists (and until we know there is none).
  const hasPayments = (billPayments ?? []).length > 0;
  const amountsLocked = !billPayments || hasPayments;

  const recent = useMemo(() => bills ?? [], [bills]);

  // The supplier's items with their lots, derived from stock lots — so a
  // settlement can be prepared for everything, one item, or a single lot.
  const supplierItems = useMemo(() => {
    const bySupplier = (lots ?? []).filter((l) => l.supplierId === supplierId);
    const map = new Map<string, typeof bySupplier>();
    for (const l of bySupplier) {
      if (!map.has(l.itemId)) map.set(l.itemId, []);
      map.get(l.itemId)!.push(l);
    }
    return [...map.entries()]
      .map(([id, itemLots]) => ({
        id,
        name: itemName(id),
        lots: [...itemLots].sort((a, b) => a.lotNumber.localeCompare(b.lotNumber)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [lots, supplierId, itemName]);

  const lotNumber = (id?: string | null) => (lots ?? []).find((l) => l.id === id)?.lotNumber ?? 'Lot';

  /** Decode the scope select into API params. */
  const scopeParams = scope.startsWith('lot:')
    ? { lotId: scope.slice(4) }
    : scope.startsWith('item:')
      ? { itemId: scope.slice(5) }
      : {};
  const netPayable = previewData
    ? previewData.net - previewData.transport - Number(labour || 0) - Number(crate || 0) - Number(other || 0)
    : 0;
  const advanceTotal = previewData?.advanceTotal ?? 0;
  const remainingPayable = netPayable - advanceTotal;
  const remainingOf = (b: SupplierBill) => b.netPayable - (b.advanceAdjusted ?? 0);

  const runPreview = async () => {
    setError(null);
    setPreviewData(null);
    try {
      const res = await preview({ supplierId, ...scopeParams, fromDate, toDate }).unwrap();
      setPreviewData(res);
    } catch {
      setError('Could not load supplier sales for this range.');
    }
  };

  const generate = async () => {
    setError(null);
    try {
      const bill = await createBill({
        supplierId, ...scopeParams, fromDate, toDate, date: today(),
        labourCharges: Number(labour || 0), crateCharges: Number(crate || 0), otherCharges: Number(other || 0),
      }).unwrap();
      setToast(`Bill ${bill.billNumber} · net payable ${formatCurrency(bill.netPayable, false)}`);
      setPreviewData(null);
      setLabour('0'); setCrate('0'); setOther('0');
    } catch (e) {
      const msg = (e as { data?: { message?: string | string[] } })?.data?.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Could not generate bill.');
    }
  };

  const openPay = (bill: SupplierBill) => {
    setDetail(null);
    setPayBill(bill);
    setPayAmount(String(Math.max(0, remainingOf(bill))));
    setPayMode('cash');
  };
  const openEdit = (b: SupplierBill) => {
    setForm({ date: b.date, labour: String(b.labourCharges), crate: String(b.crateCharges), other: String(b.otherCharges), notes: b.notes ?? '' });
    setDialogError(null);
    setDetail(null);
    setEditBill(b);
  };
  const editedNet = editBill
    ? editBill.grossSales - editBill.commissionAmount - editBill.marketFeeAmount - (editBill.transportCharges ?? 0)
      - Number(form.labour || 0) - Number(form.crate || 0) - Number(form.other || 0)
    : 0;
  const saveEdit = async () => {
    if (!editBill) return;
    setDialogError(null);
    try {
      await updateBill({
        id: editBill.id,
        body: {
          date: form.date,
          notes: form.notes.trim(),
          ...(amountsLocked ? {} : { labourCharges: Number(form.labour || 0), crateCharges: Number(form.crate || 0), otherCharges: Number(form.other || 0) }),
        },
      }).unwrap();
      setToast(`${editBill.billNumber} updated`);
      setEditBill(null);
    } catch (e) {
      setDialogError(errorText(e, 'Could not update the bill.'));
    }
  };
  const doDelete = async () => {
    if (!confirmDelete) return;
    setDialogError(null);
    try {
      await deleteBill(confirmDelete.id).unwrap();
      setToast(`${confirmDelete.billNumber} deleted — its sales can be settled again`);
      setPreviewData(null);
      setConfirmDelete(null);
    } catch (e) {
      setDialogError(errorText(e, 'Could not delete the bill.'));
    }
  };
  const doDeletePayment = async () => {
    if (!confirmPayment) return;
    setDialogError(null);
    try {
      await deletePayment({ billId: confirmPayment.bill.id, paymentId: confirmPayment.payment.id }).unwrap();
      setToast(`Payment ${confirmPayment.payment.paymentNumber} removed`);
      setConfirmPayment(null);
    } catch (e) {
      setDialogError(errorText(e, 'Could not remove the payment.'));
    }
  };
  const submitPay = async () => {
    if (!payBill) return;
    await createPayment({
      supplierId: payBill.supplierId, date: today(), amount: Number(payAmount), paymentMode: payMode, billId: payBill.id,
    }).unwrap();
    setToast(`Payment recorded for ${payBill.billNumber}`);
    setPayBill(null);
  };

  return (
    <Box sx={{ display: 'flex', alignItems: { lg: 'stretch' }, flexDirection: { xs: 'column', lg: 'row' } }}>
      {/* ---- Bill form (left) ---- */}
      <Stack spacing={2} sx={{ flex: { lg: '0 1 760px' }, width: '100%' }}>
        <Typography variant="h6" sx={{ fontWeight: 800 }}>Supplier Settlement</Typography>

        <Card>
          <CardContent>
            <Stack spacing={2}>
              <TextField select label="Supplier" value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setScope(''); setPreviewData(null); }}>
                {suppliers.filter((s) => s.isActive).map((s) => (
                  <MenuItem key={s.id} value={s.id}>{s.name}{s.village ? ` · ${s.village}` : ''}</MenuItem>
                ))}
              </TextField>
              <TextField
                select
                label="Item / Lot"
                value={scope}
                onChange={(e) => { setScope(e.target.value); setPreviewData(null); }}
                disabled={!supplierId}
                helperText={
                  !supplierId
                    ? 'Pick a supplier first'
                    : supplierItems.length === 0
                      ? 'No lots from this supplier yet'
                      : 'Settle everything, one item, or a single lot'
                }
              >
                <MenuItem value="">All items &amp; lots</MenuItem>
                {supplierItems.flatMap((it) => [
                  <ListSubheader key={`h-${it.id}`}>{it.name}</ListSubheader>,
                  <MenuItem key={`item-${it.id}`} value={`item:${it.id}`}>
                    All {it.name} lots ({it.lots.length})
                  </MenuItem>,
                  ...it.lots.map((l) => {
                    // Prefer the bill that actually settled the lot (stamped on it); fall back to any lot-wise bill.
                    const settledBill = recent.find((b) => b.id === l.freightBillId) ?? recent.find((b) => b.lotId === l.id);
                    const done = Boolean(settledBill) && l.status === 'closed';
                    return (
                      <MenuItem key={`lot-${l.id}`} value={`lot:${l.id}`} sx={{ pl: 4 }} disabled={done}>
                        {l.lotNumber} · {l.weightArrived}kg arrived{l.status === 'closed' ? ' · sold out' : ''}
                        {settledBill ? ` · settled (${settledBill.billNumber})` : ''}
                      </MenuItem>
                    );
                  }),
                ])}
              </TextField>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="From" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} InputLabelProps={{ shrink: true }} />
                <TextField label="To" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} InputLabelProps={{ shrink: true }} />
              </Stack>
              <Button variant="outlined" onClick={runPreview} disabled={!supplierId || previewing}>
                {previewing ? 'Loading…' : 'Preview sales'}
              </Button>

              {previewData && (
                <>
                  <Divider />
                  {previewData.saleLineCount === 0 && (
                    <Alert severity="info">
                      {(previewData.settledBy ?? []).length > 0
                        ? `Nothing left to settle — these sales are already covered by ${previewData.settledBy!.join(', ')}.`
                        : 'No unsettled sales for this supplier in the selected range.'}
                    </Alert>
                  )}
                  {/* Lot-wise detail: exactly which lots this settlement covers. */}
                  {previewData.lots.length > 0 && (
                    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, overflowX: 'auto' }}>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell sx={{ fontWeight: 700 }}>Lot</TableCell>
                            <TableCell sx={{ fontWeight: 700 }}>Item</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Qty</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Weight</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>Net</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {previewData.lots.map((l) => (
                            <TableRow key={`${l.lotId}-${l.itemId}`}>
                              <TableCell>{l.lotNumber}</TableCell>
                              <TableCell>{itemName(l.itemId)}</TableCell>
                              <TableCell align="right">{l.qty}</TableCell>
                              <TableCell align="right">{l.weight} kg</TableCell>
                              <TableCell align="right">{formatCurrency(l.net, false)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Box>
                  )}
                  <Stack spacing={0.5}>
                    <Row label={`Supplier value (${previewData.saleLineCount} lines · ${previewData.lots.length} lot(s))`} value={previewData.gross} />
                    <Row label="− Commission" value={-previewData.commission} />
                    <Row label="− Market fee" value={-previewData.marketFee} />
                    <Row label="Supplier net" value={previewData.net} bold />
                    <Row label="− Transport (bhada) · from arrival" value={-previewData.transport} />
                  </Stack>
                  {/* Freight is never typed here: it comes from the Arrival Entry of the
                      lot(s) being settled, apportioned by weight share of the arrival. */}
                  {(previewData.transportDetail ?? []).length > 0 ? (
                    <Stack spacing={0.25}>
                      {previewData.transportDetail!.map((t) => (
                        <Stack key={t.arrivalId} direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="caption" color="text.secondary">
                            {t.arrivalNumber} · {t.arrivalDate} · freight {formatCurrency(t.arrivalTransport, false)}
                            {t.shareWeight < t.arrivalWeight
                              ? ` × ${formatNumber(t.shareWeight)} / ${formatNumber(t.arrivalWeight)} kg`
                              : ' · full arrival'}
                          </Typography>
                          <Typography variant="caption" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>−{formatCurrency(t.amount, false)}</Typography>
                        </Stack>
                      ))}
                      <Typography variant="caption" color="text.secondary">
                        {scope
                          ? `${scope.startsWith('lot:') ? 'Lot-wise' : 'Item-wise'} settlement: freight is taken from the arrival entry and apportioned by the weight share of the lines being settled.`
                          : 'Freight is summed from this supplier\'s arrival entries in the selected period.'}
                      </Typography>
                    </Stack>
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      No freight recorded on the arrival entr{scope.startsWith('lot:') ? 'y for this lot' : 'ies in this period'}.
                    </Typography>
                  )}
                  <Typography variant="caption" color="text.secondary">Other settlement deductions</Typography>
                  <Stack direction="row" spacing={1.5}>
                    <TextField size="small" label="Labour ₹" type="number" value={labour} onChange={(e) => setLabour(e.target.value)} />
                    <TextField size="small" label="Crate ₹" type="number" value={crate} onChange={(e) => setCrate(e.target.value)} />
                    <TextField size="small" label="Other ₹" type="number" value={other} onChange={(e) => setOther(e.target.value)} />
                  </Stack>
                  <Box sx={{ display: 'flex', alignItems: 'center', bgcolor: 'success.main', color: '#fff', borderRadius: 2, px: 2, py: 1.5 }}>
                    <Typography sx={{ flexGrow: 1, fontWeight: 700 }}>Net payable</Typography>
                    <Typography variant="h6" sx={{ fontWeight: 800 }}>{formatCurrency(netPayable, false)}</Typography>
                  </Box>
                  {/* Advances already paid against these lots — adjusted date-wise, oldest first. */}
                  {(previewData.advances ?? []).length > 0 && (
                    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 0.5 }}>Advance payments adjusted (date-wise)</Typography>
                      <Stack spacing={0.25}>
                        {previewData.advances!.map((a) => (
                          <Stack key={a.paymentId} direction="row" justifyContent="space-between" spacing={2}>
                            <Typography variant="body2" color="text.secondary">
                              {a.date} · {a.paymentNumber} · {a.paymentMode.toUpperCase()} · lot {a.lotNumber}{a.reference ? ` · ${a.reference}` : ''}
                            </Typography>
                            <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>−{formatCurrency(a.amount, false)}</Typography>
                          </Stack>
                        ))}
                        <Divider sx={{ my: 0.5 }} />
                        <Row label="Total advance adjusted" value={-advanceTotal} bold />
                        <Row label={remainingPayable >= 0 ? 'Remaining net payable' : 'Excess advance (supplier credit)'} value={Math.abs(remainingPayable)} bold />
                      </Stack>
                    </Box>
                  )}
                  {error && <Alert severity="error">{error}</Alert>}
                  <Button variant="contained" onClick={generate} disabled={creating || previewData.saleLineCount === 0}>
                    {creating ? 'Generating…' : 'Generate Settlement Bill'}
                  </Button>
                  {previewData.saleLineCount === 0 && (
                    <Alert severity="info">No lot-linked sales for this supplier in the selected range.</Alert>
                  )}
                </>
              )}
              {error && !previewData && <Alert severity="error">{error}</Alert>}
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      {/* ---- Divider between form and recent activity ---- */}
      <Divider orientation="vertical" flexItem sx={{ ml: { lg: 'auto' }, mr: { lg: 3 }, display: { xs: 'none', lg: 'block' } }} />

      {/* ---- Settlement bills (far right) ---- */}
      <Box sx={{ width: { xs: '100%', lg: 360 }, flexShrink: 0, mt: { xs: 2, lg: 0 } }}>
        <Box sx={{ position: { lg: 'sticky' }, top: { lg: 16 } }}>
          <Card variant="outlined">
            <CardContent sx={{ pb: '8px !important' }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <HistoryRoundedIcon color="primary" fontSize="small" />
                <Typography variant="subtitle1" sx={{ fontWeight: 800, flexGrow: 1 }}>Settlement bills</Typography>
                <Chip size="small" label={recent.length} />
              </Stack>
              {recent.length === 0 ? (
                <Typography color="text.secondary" variant="body2" sx={{ py: 3, textAlign: 'center' }}>
                  No bills generated yet. Generated bills show here.
                </Typography>
              ) : (
                <Stack spacing={1} sx={{ maxHeight: { lg: 'calc(100dvh - 220px)' }, overflowY: { lg: 'auto' }, pr: { lg: 0.5 }, '& > *': { flexShrink: 0 } }}>
                  {recent.map((b) => (
                    <Card key={b.id} variant="outlined">
                      <CardContent sx={{ py: '10px !important' }}>
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <Box onClick={() => setDetail(b)} sx={{ flexGrow: 1, minWidth: 0, cursor: 'pointer' }}>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <Typography sx={{ fontWeight: 700 }} noWrap>{supplierName(b.supplierId)}</Typography>
                              <Chip size="small" label={b.status} color={b.status === 'paid' ? 'success' : 'warning'} sx={{ height: 18, fontSize: '0.6rem' }} />
                            </Stack>
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                              {b.billNumber} · {b.lotId ? `Lot ${lotNumber(b.lotId)}` : b.itemId ? itemName(b.itemId) : 'All items'} · {b.fromDate}→{b.toDate}
                            </Typography>
                          </Box>
                          <Box sx={{ textAlign: 'right' }}>
                            <Typography sx={{ fontWeight: 800 }}>{formatCurrency(b.netPayable)}</Typography>
                            {(b.advanceAdjusted ?? 0) > 0 && (
                              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                adv. {formatCurrency(b.advanceAdjusted!)} · due {formatCurrency(Math.max(0, remainingOf(b)))}
                              </Typography>
                            )}
                            {b.status !== 'paid'
                              ? <Button size="small" onClick={() => openPay(b)}>Pay</Button>
                              : <IconButton size="small" onClick={() => setDetail(b)}><ChevronRightRoundedIcon fontSize="small" /></IconButton>}
                          </Box>
                        </Stack>
                      </CardContent>
                    </Card>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Box>
      </Box>

      {/* ---- Bill detail dialog ---- */}
      <Dialog open={Boolean(detail)} onClose={() => setDetail(null)} fullWidth maxWidth="xs">
        {detail && (
          <>
            <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
              <Box sx={{ flexGrow: 1 }}>
                {supplierName(detail.supplierId)}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 400 }}>
                  {detail.billNumber} · {detail.lotId ? `Lot ${lotNumber(detail.lotId)}` : detail.itemId ? itemName(detail.itemId) : 'All items'} · {detail.fromDate}→{detail.toDate}
                </Typography>
              </Box>
              <Chip size="small" label={detail.status} color={detail.status === 'paid' ? 'success' : 'warning'} />
              <IconButton onClick={() => setDetail(null)} size="small"><CloseRoundedIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={0.5}>
                <Row label="Supplier value" value={detail.grossSales} />
                <Row label="− Commission" value={-detail.commissionAmount} />
                <Row label="− Market fee" value={-detail.marketFeeAmount} />
                <Row label="− Transport (bhada)" value={-(detail.transportCharges ?? 0)} />
                <Row label="− Labour" value={-detail.labourCharges} />
                <Row label="− Crate" value={-detail.crateCharges} />
                <Row label="− Other" value={-detail.otherCharges} />
                <Divider sx={{ my: 1 }} />
                <Row label="Net payable" value={detail.netPayable} bold />
                {(detail.advanceAdjusted ?? 0) > 0 && (
                  <>
                    <Row label="− Advance adjusted" value={-(detail.advanceAdjusted ?? 0)} />
                    <Row label={remainingOf(detail) >= 0 ? 'Remaining to pay' : 'Excess advance (credit)'} value={Math.abs(remainingOf(detail))} bold />
                  </>
                )}
                {detail.notes && <Typography variant="body2" color="text.secondary">Notes: {detail.notes}</Typography>}
                {hasPayments && (
                  <>
                    <Divider sx={{ my: 1 }} />
                    <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>Payments recorded</Typography>
                    {billPayments!.map((p) => (
                      <Stack key={p.id} direction="row" alignItems="center" spacing={1}>
                        <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
                          {p.paymentNumber} · {p.date} · {p.paymentMode.toUpperCase()}
                        </Typography>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(p.amount, false)}</Typography>
                        {isAdmin && (
                          <IconButton size="small" color="error" aria-label={`Remove payment ${p.paymentNumber}`} onClick={() => { setDialogError(null); setDetail(null); setConfirmPayment({ bill: detail, payment: p }); }}>
                            <DeleteOutlineRoundedIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                    ))}
                    {isAdmin && (
                      <Typography variant="caption" color="text.secondary">
                        To delete this bill or change its amounts, remove its payments first.
                      </Typography>
                    )}
                  </>
                )}
                {paymentsFailed && <Alert severity="warning">Could not load this bill's payments.</Alert>}
              </Stack>
            </DialogContent>
            {(isAdmin || detail.status !== 'paid') && (
              <DialogActions sx={{ p: 2 }}>
                {isAdmin && (
                  <>
                    <Button color="error" startIcon={<DeleteOutlineRoundedIcon />} disabled={amountsLocked} onClick={() => { setDialogError(null); setDetail(null); setConfirmDelete(detail); }}>Delete</Button>
                    <Button startIcon={<EditRoundedIcon />} onClick={() => openEdit(detail)}>Edit</Button>
                  </>
                )}
                {detail.status !== 'paid' && <Button variant="contained" onClick={() => openPay(detail)}>Record Payment</Button>}
              </DialogActions>
            )}
          </>
        )}
      </Dialog>

      {/* ---- Edit dialog (admin only) ---- */}
      <Dialog open={Boolean(editBill)} onClose={() => setEditBill(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Edit bill {editBill?.billNumber}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Bill date" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} InputLabelProps={{ shrink: true }} />
            <Stack direction="row" spacing={1.5}>
              <TextField label="Labour ₹" type="number" disabled={amountsLocked} value={form.labour} onChange={(e) => setForm((f) => ({ ...f, labour: e.target.value }))} />
              <TextField label="Crate ₹" type="number" disabled={amountsLocked} value={form.crate} onChange={(e) => setForm((f) => ({ ...f, crate: e.target.value }))} />
              <TextField label="Other ₹" type="number" disabled={amountsLocked} value={form.other} onChange={(e) => setForm((f) => ({ ...f, other: e.target.value }))} />
            </Stack>
            <TextField label="Notes (optional)" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            <Row label="Net payable" value={editedNet} bold />
            <Typography variant="caption" color="text.secondary">
              {hasPayments
                ? 'Amounts are locked because a payment is recorded on this bill.'
                : 'To change the supplier, lot or period, delete this bill and generate it again.'}
            </Typography>
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditBill(null)}>Cancel</Button>
          <Button variant="contained" onClick={saveEdit} disabled={!form.date || updating || [form.labour, form.crate, form.other].some((v) => Number(v) < 0)}>
            {updating ? 'Saving…' : 'Save changes'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- Delete bill confirm (admin only) ---- */}
      <Dialog open={Boolean(confirmDelete)} onClose={() => setConfirmDelete(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Delete bill {confirmDelete?.billNumber}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            This permanently deletes the {formatCurrency(confirmDelete?.netPayable ?? 0, false)} settlement for{' '}
            <strong>{confirmDelete ? supplierName(confirmDelete.supplierId) : ''}</strong>. Its sales, freight and
            advances become unsettled, so you can generate a new bill for them. This cannot be undone.
          </Typography>
          {dialogError && <Alert severity="error" sx={{ mt: 2 }}>{dialogError}</Alert>}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete} disabled={deleting}>{deleting ? 'Deleting…' : 'Delete'}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Remove payment confirm (admin only) ---- */}
      <Dialog open={Boolean(confirmPayment)} onClose={() => setConfirmPayment(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Remove payment {confirmPayment?.payment.paymentNumber}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            This permanently removes the {formatCurrency(confirmPayment?.payment.amount ?? 0, false)} payment on{' '}
            {confirmPayment?.bill.billNumber} from your cash/bank books, and the amount becomes due to the supplier again.
            Only do this if the payment was recorded by mistake.
          </Typography>
          {dialogError && <Alert severity="error" sx={{ mt: 2 }}>{dialogError}</Alert>}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setConfirmPayment(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDeletePayment} disabled={deletingPayment}>{deletingPayment ? 'Removing…' : 'Remove payment'}</Button>
        </DialogActions>
      </Dialog>

      {/* ---- Pay dialog ---- */}
      <Dialog open={Boolean(payBill)} onClose={() => setPayBill(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Pay supplier</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Amount ₹" type="number" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
            <TextField select label="Mode" value={payMode} onChange={(e) => setPayMode(e.target.value as PaymentMode)}>
              {(['cash', 'upi', 'bank'] as PaymentMode[]).map((m) => <MenuItem key={m} value={m}>{m.toUpperCase()}</MenuItem>)}
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setPayBill(null)}>Cancel</Button>
          <Button variant="contained" onClick={submitPay} disabled={!(Number(payAmount) > 0) || paying}>Record Payment</Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={Boolean(toast)} autoHideDuration={3500} onClose={() => setToast(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="success" onClose={() => setToast(null)} sx={{ width: '100%' }}>{toast}</Alert>
      </Snackbar>
    </Box>
  );
}

function Row({ label, value, bold }: { label: string; value: number; bold?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: bold ? 800 : 600 }}>{formatCurrency(value, false)}</Typography>
    </Stack>
  );
}
