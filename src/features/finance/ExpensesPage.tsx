import { useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardActionArea,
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
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import {
  useCreateExpenseMutation,
  useDeleteExpenseMutation,
  useGetExpenseCategoriesQuery,
  useGetExpensesQuery,
  useUpdateExpenseMutation,
} from '@/api/financeApi';
import { useAppSelector } from '@/store/hooks';
import { formatCurrency } from '@/utils/format';
import type { PaymentMode } from '@/types/domain';
import { DEFAULT_EXPENSE_CATEGORIES, type Expense } from '@/types/finance';

const PAYMENT_MODES: PaymentMode[] = ['cash', 'upi', 'bank'];
const RECENT_LIMIT = 20;
const errorText = (e: unknown, fallback: string) => {
  const msg = (e as { data?: { message?: string | string[] } })?.data?.message;
  return Array.isArray(msg) ? msg.join(', ') : msg ?? fallback;
};
const today = () => new Date().toISOString().slice(0, 10);

export default function ExpensesPage() {
  const { data: expenses } = useGetExpensesQuery();
  const { data: categoryList } = useGetExpenseCategoriesQuery();
  const [createExpense, { isLoading: saving }] = useCreateExpenseMutation();
  const [updateExpense, { isLoading: updating }] = useUpdateExpenseMutation();
  const [deleteExpense, { isLoading: deleting }] = useDeleteExpenseMutation();
  // Editing/deleting changes the cash and bank books — admin only, as on the API.
  const isAdmin = useAppSelector((s) => s.auth.user?.role) === 'org_admin';

  const [date, setDate] = useState(today());
  const [category, setCategory] = useState('labour');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [notes, setNotes] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Expense | null>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [form, setForm] = useState({ date: '', category: '', amount: '', paymentMode: 'cash' as PaymentMode, notes: '' });
  const [confirmDelete, setConfirmDelete] = useState<Expense | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Categories the user has created this session but not yet saved an expense for,
  // so they appear in the dropdown immediately.
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [catDialogOpen, setCatDialogOpen] = useState(false);
  const [newCat, setNewCat] = useState('');

  const categoryOptions = useMemo(() => {
    const merged = [...(categoryList ?? DEFAULT_EXPENSE_CATEGORIES), ...customCategories];
    return [...new Set(merged.map((c) => c.toLowerCase()))].sort((a, b) => a.localeCompare(b));
  }, [categoryList, customCategories]);
  const total = (expenses ?? []).reduce((s, e) => s + e.amount, 0);
  const recent = useMemo(() => (showAll ? expenses ?? [] : (expenses ?? []).slice(0, RECENT_LIMIT)), [expenses, showAll]);

  const addCategory = () => {
    const c = newCat.trim().toLowerCase();
    if (!c) return;
    setCustomCategories((prev) => (prev.includes(c) ? prev : [...prev, c]));
    setCategory(c);
    setNewCat('');
    setCatDialogOpen(false);
  };

  const save = async () => {
    setError(null);
    const cat = category.trim().toLowerCase();
    if (!cat) { setError('Please enter or pick a category.'); return; }
    try {
      const res = await createExpense({ date, category: cat, amount: Number(amount), paymentMode, notes: notes || undefined }).unwrap();
      setToast(`${res.expenseNumber}: ${formatCurrency(res.amount, false)}`);
      setAmount('');
      setNotes('');
    } catch (e) {
      setError(errorText(e, 'Could not save expense.'));
    }
  };

  const openEdit = (e: Expense) => {
    setForm({ date: e.date, category: e.category, amount: String(e.amount), paymentMode: e.paymentMode, notes: e.notes ?? '' });
    setDialogError(null);
    setDetail(null);
    setEditing(e);
  };

  const saveEdit = async () => {
    if (!editing) return;
    setDialogError(null);
    try {
      const res = await updateExpense({
        id: editing.id,
        body: { ...form, category: form.category.trim().toLowerCase(), amount: Number(form.amount), notes: form.notes.trim() },
      }).unwrap();
      setToast(`${res.expenseNumber} updated`);
      setEditing(null);
    } catch (e) {
      setDialogError(errorText(e, 'Could not update expense.'));
    }
  };

  const openDelete = (e: Expense) => {
    setDialogError(null);
    setDetail(null);
    setConfirmDelete(e);
  };

  const doDelete = async () => {
    if (!confirmDelete) return;
    setDialogError(null);
    try {
      await deleteExpense(confirmDelete.id).unwrap();
      setToast(`${confirmDelete.expenseNumber} deleted`);
      setConfirmDelete(null);
    } catch (e) {
      setDialogError(errorText(e, 'Could not delete expense.'));
    }
  };

  return (
    <Box sx={{ display: 'flex', alignItems: { lg: 'stretch' }, flexDirection: { xs: 'column', lg: 'row' } }}>
      {/* ---- Entry form (left) ---- */}
      <Stack spacing={2} sx={{ flex: { lg: '0 1 760px' }, width: '100%' }}>
        <Typography variant="h6" sx={{ fontWeight: 800 }}>Expenses</Typography>

        <Card>
          <CardContent>
            <Stack spacing={2}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ flex: 1 }}>
                  <Autocomplete
                    freeSolo
                    fullWidth
                    options={categoryOptions}
                    inputValue={category}
                    onInputChange={(_, v) => setCategory(v)}
                    renderOption={(props, option) => (
                      <li {...props} style={{ textTransform: 'capitalize' }}>{option}</li>
                    )}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Category"
                        placeholder="Pick or type a category"
                        sx={{ '& input': { textTransform: 'capitalize' } }}
                      />
                    )}
                  />
                  <Button
                    variant="outlined"
                    startIcon={<AddRoundedIcon />}
                    onClick={() => { setNewCat(''); setCatDialogOpen(true); }}
                    sx={{ flexShrink: 0, whiteSpace: 'nowrap', height: 56 }}
                  >
                    New
                  </Button>
                </Stack>
                <TextField label="Amount ₹" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} inputProps={{ inputMode: 'decimal' }} sx={{ flex: 1 }} />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
                <TextField select label="Mode" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}>
                  {PAYMENT_MODES.map((p) => <MenuItem key={p} value={p}>{p.toUpperCase()}</MenuItem>)}
                </TextField>
              </Stack>
              <TextField label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
              {error && <Alert severity="error">{error}</Alert>}
              <Button size="large" variant="contained" startIcon={<ReceiptLongRoundedIcon />} onClick={save} disabled={!(Number(amount) > 0) || !category.trim() || saving}>
                {saving ? 'Saving…' : 'Add Expense'}
              </Button>
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      {/* ---- Divider between form and recent activity ---- */}
      <Divider orientation="vertical" flexItem sx={{ ml: { lg: 'auto' }, mr: { lg: 3 }, display: { xs: 'none', lg: 'block' } }} />

      {/* ---- Recent expenses (far right) ---- */}
      <Box sx={{ width: { xs: '100%', lg: 360 }, flexShrink: 0, mt: { xs: 2, lg: 0 } }}>
        <Box sx={{ position: { lg: 'sticky' }, top: { lg: 16 } }}>
          <Card variant="outlined">
            <CardContent sx={{ pb: '8px !important' }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <HistoryRoundedIcon color="primary" fontSize="small" />
                <Typography variant="subtitle1" sx={{ fontWeight: 800, flexGrow: 1 }}>Recent expenses</Typography>
                <Chip size="small" label={(expenses ?? []).length} />
              </Stack>
              {recent.length > 0 && (
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 1, px: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">Total</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 800, color: 'error.main' }}>{formatCurrency(total, false)}</Typography>
                </Stack>
              )}
              {recent.length === 0 ? (
                <Typography color="text.secondary" variant="body2" sx={{ py: 3, textAlign: 'center' }}>
                  No expenses yet. Saved expenses show here.
                </Typography>
              ) : (
                <Stack spacing={1} sx={{ maxHeight: { lg: 'calc(100dvh - 220px)' }, overflowY: { lg: 'auto' }, pr: { lg: 0.5 }, '& > *': { flexShrink: 0 } }}>
                  {recent.map((e) => (
                    <Card key={e.id} variant="outlined">
                      <CardActionArea onClick={() => setDetail(e)} sx={{ p: 1.25 }}>
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <Typography sx={{ fontWeight: 700, textTransform: 'capitalize' }} noWrap>{e.category}</Typography>
                              <Chip size="small" label={e.paymentMode} sx={{ height: 18, fontSize: '0.6rem' }} />
                            </Stack>
                            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                              {e.expenseNumber} · {e.date}{e.notes ? ` · ${e.notes}` : ''}
                            </Typography>
                          </Box>
                          <Typography sx={{ fontWeight: 800, color: 'error.main' }}>{formatCurrency(e.amount)}</Typography>
                          <ChevronRightRoundedIcon color="action" fontSize="small" />
                        </Stack>
                      </CardActionArea>
                    </Card>
                  ))}
                  {(expenses ?? []).length > RECENT_LIMIT && (
                    <Button size="small" onClick={() => setShowAll((v) => !v)}>
                      {showAll ? 'Show fewer' : `Show all ${(expenses ?? []).length}`}
                    </Button>
                  )}
                </Stack>
              )}
            </CardContent>
          </Card>
        </Box>
      </Box>

      {/* ---- Detail dialog ---- */}
      <Dialog open={Boolean(detail)} onClose={() => setDetail(null)} fullWidth maxWidth="xs">
        {detail && (
          <>
            <DialogTitle sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1, textTransform: 'capitalize' }}>
              <Box sx={{ flexGrow: 1 }}>
                {detail.category}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 400, textTransform: 'none' }}>
                  {detail.expenseNumber} · {detail.date}
                </Typography>
              </Box>
              <IconButton onClick={() => setDetail(null)} size="small"><CloseRoundedIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={1.25}>
                <Row label="Amount" value={formatCurrency(detail.amount, false)} strong />
                <Row label="Payment mode" value={detail.paymentMode} cap />
                {detail.notes && <Row label="Notes" value={detail.notes} />}
              </Stack>
            </DialogContent>
            {isAdmin && (
              <DialogActions sx={{ p: 2 }}>
                <Button color="error" startIcon={<DeleteOutlineRoundedIcon />} onClick={() => openDelete(detail)}>Delete</Button>
                <Button variant="contained" startIcon={<EditRoundedIcon />} onClick={() => openEdit(detail)}>Edit</Button>
              </DialogActions>
            )}
          </>
        )}
      </Dialog>

      {/* ---- Edit dialog (admin only) ---- */}
      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Edit expense {editing?.expenseNumber}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Autocomplete
              freeSolo
              fullWidth
              options={categoryOptions}
              inputValue={form.category}
              onInputChange={(_, v) => setForm((f) => ({ ...f, category: v }))}
              renderOption={(props, option) => (
                <li {...props} style={{ textTransform: 'capitalize' }}>{option}</li>
              )}
              renderInput={(params) => (
                <TextField {...params} label="Category" sx={{ '& input': { textTransform: 'capitalize' } }} />
              )}
            />
            <TextField label="Amount ₹" type="number" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} inputProps={{ inputMode: 'decimal' }} />
            <TextField label="Date" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} InputLabelProps={{ shrink: true }} />
            <TextField select label="Mode" value={form.paymentMode} onChange={(e) => setForm((f) => ({ ...f, paymentMode: e.target.value as PaymentMode }))}>
              {[...new Set([...PAYMENT_MODES, form.paymentMode])].map((p) => <MenuItem key={p} value={p}>{p.toUpperCase()}</MenuItem>)}
            </TextField>
            <TextField label="Notes (optional)" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            {dialogError && <Alert severity="error">{dialogError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditing(null)}>Cancel</Button>
          <Button variant="contained" onClick={saveEdit} disabled={!(Number(form.amount) > 0) || !form.category.trim() || !form.date || updating}>
            {updating ? 'Saving…' : 'Save changes'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ---- Delete confirm (admin only) ---- */}
      <Dialog open={Boolean(confirmDelete)} onClose={() => setConfirmDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Delete expense {confirmDelete?.expenseNumber}?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            This permanently deletes the {formatCurrency(confirmDelete?.amount ?? 0, false)}{' '}
            <strong>{confirmDelete?.category}</strong> expense and removes it from your cash/bank books. This cannot be undone.
          </Typography>
          {dialogError && <Alert severity="error" sx={{ mt: 2 }}>{dialogError}</Alert>}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={doDelete} disabled={deleting}>
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Create-category dialog */}
      <Dialog open={catDialogOpen} onClose={() => setCatDialogOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>New expense category</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label="Category name"
            placeholder="e.g. Diesel, Packaging, Loading"
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addCategory(); }}
            sx={{ mt: 1, '& input': { textTransform: 'capitalize' } }}
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setCatDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={addCategory} disabled={!newCat.trim()}>Add</Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={Boolean(toast)} autoHideDuration={3000} onClose={() => setToast(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="success" onClose={() => setToast(null)} sx={{ width: '100%' }}>{toast}</Alert>
      </Snackbar>
    </Box>
  );
}

function Row({ label, value, strong, cap }: { label: string; value: string; strong?: boolean; cap?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: strong ? 800 : 600, textTransform: cap ? 'capitalize' : 'none' }}>{value}</Typography>
    </Stack>
  );
}
