import { useEffect, useRef, useState } from 'react';
import { keyframes } from '@emotion/react';
import {
  Box,
  ButtonBase,
  CircularProgress,
  Tooltip,
  useMediaQuery,
  type SxProps,
  type Theme,
} from '@mui/material';
import { alpha, darken, useTheme } from '@mui/material/styles';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import ShoppingCartRoundedIcon from '@mui/icons-material/ShoppingCartRounded';

/**
 * "Transport" Save button for bill forms.
 *
 * Visual only: on click it morphs into a small truck, idles while `onSubmit`
 * runs, then drives off to the right and uncovers a confirmation card. All
 * saving / validation / error handling stays in the caller's `onSubmit`.
 *
 * onSubmit contract:
 *   resolves { billNumber } → success, show that number
 *   resolves undefined      → success, fall back to the `billNumber` prop
 *   resolves false          → failed, caller already showed its error; reset quietly
 *   throws                  → reset, then `onError`
 */
export type BillSubmitResult = { billNumber?: string } | false | undefined;

export interface BillTruckButtonProps {
  billType: 'sale' | 'purchase';
  /** Formatted total, e.g. "₹48,500.00". */
  amount: string;
  label?: string;
  /** Confirmation title. */
  title?: string;
  /** Fallback bill number (edits, where it's known up front). */
  billNumber?: string;
  /** Line under the title, e.g. "City Mart · 13 Dec 2026". */
  subtext?: string;
  onSubmit: () => Promise<BillSubmitResult>;
  /** Form-validation gate. */
  disabled?: boolean;
  /** Tooltip shown while disabled, explaining what's missing. */
  disabledReason?: string;
  /** Called once the confirmation has been shown for `completeDelayMs`. */
  onComplete?: () => void;
  completeDelayMs?: number;
  /** When set, return to the normal button this long after `onComplete`. */
  resetAfterMs?: number;
  onError?: (error: unknown) => void;
  fullWidth?: boolean;
  /** Layout styles for the outer wrapper (width, flex…). */
  sx?: SxProps<Theme>;
}

type Phase = 'idle' | 'saving' | 'loaded' | 'drive' | 'done';

// ---- Geometry: everything in px from the button height (theme's large button) ----
const H = 56;
const TRAILER_LEFT = 10;
const TRAILER_RIGHT = 48; // room for the cab
const TRAILER_TOP = 9;
const TRAILER_BOTTOM = 17;
const CAB_W = 44;
const CAB_RIGHT = 2;
const WHEEL_R = 6;
const WHEEL_CY = H - 13;
/** Trailer never longer than 4× the height, so a full-width button doesn't make a train. */
const MAX_RIG = 4 * H + TRAILER_LEFT + TRAILER_RIGHT;

// ---- Timing ----
const MORPH_MS = 350;
const NUMBER_SHOW_MS = 300;
const DRIVE_MS = 1400;
const EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';

const drive = keyframes`from { transform: translateX(0) } to { transform: translateX(110%) }`;
// % of the 2×-wide clip wrapper: its right edge trails the truck's back edge.
const mask = keyframes`from { transform: translateX(-50%) } to { transform: translateX(5%) }`;
// % of the card: moves opposite to the wrapper so the card stays put on screen.
const unmask = keyframes`from { transform: translateX(100%) } to { transform: translateX(-10%) }`;
const bounce = keyframes`from { transform: translateY(0) } to { transform: translateY(-1px) }`;
const spin = keyframes`from { transform: rotate(0deg) } to { transform: rotate(360deg) }`;
const draw = keyframes`to { stroke-dashoffset: 0 }`;
const fadeIn = keyframes`from { opacity: 0 } to { opacity: 1 }`;

const CAB_CREAM = '#f3ead6';
const HUB = '#cfd5d2';

export default function BillTruckButton({
  billType,
  amount,
  label,
  title,
  billNumber,
  subtext,
  onSubmit,
  disabled = false,
  disabledReason,
  onComplete,
  completeDelayMs = 1200,
  resetAfterMs,
  onError,
  fullWidth = false,
  sx,
}: BillTruckButtonProps) {
  const theme = useTheme();
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const isSale = billType === 'sale';
  const text = label ?? (isSale ? 'Save Sale Bill' : 'Save Purchase Bill');
  const doneTitle = title ?? (isSale ? 'Sale Bill Saved' : 'Purchase Bill Saved');
  const noun = text.replace(/^(save|update)\s+/i, '').toLowerCase();
  const Icon = isSale ? ReceiptLongRoundedIcon : ShoppingCartRoundedIcon;

  // Colours come from the live theme (org accent + dark mode); purchase = deeper accent.
  const { primary } = theme.palette;
  const base = isSale ? primary.main : primary.dark;
  const hover = isSale ? primary.dark : darken(primary.dark, 0.2);
  const ink = primary.contrastText;
  const metal = theme.palette.mode === 'dark' ? theme.palette.grey[600] : theme.palette.grey[800];
  const radius = Math.max(8, Number(theme.shape.borderRadius) - 2); // same as MuiButton root

  const [phase, setPhase] = useState<Phase>('idle');
  const [runId, setRunId] = useState(0);
  const [geo, setGeo] = useState({ w: 240, rig: 240 });
  const [shownNo, setShownNo] = useState<string | undefined>(undefined);
  const [announce, setAnnounce] = useState('');

  const rootRef = useRef<HTMLButtonElement>(null);
  // Ref (not state) so a fast second tap in the same frame can't submit twice.
  const busyRef = useRef(false);
  const timers = useRef<number[]>([]);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
  }, []);

  const later = (ms: number, fn: () => void) => {
    const id = window.setTimeout(() => {
      timers.current = timers.current.filter((t) => t !== id);
      if (mounted.current) fn();
    }, ms);
    timers.current.push(id);
  };
  const wait = (ms: number) => new Promise<void>((resolve) => later(ms, resolve));

  const reset = () => {
    busyRef.current = false;
    setPhase('idle');
    setShownNo(undefined);
    setAnnounce('');
    setRunId((n) => n + 1); // remount the truck so nothing animates back
  };

  const finish = () => {
    onComplete?.();
    if (resetAfterMs != null) later(resetAfterMs, reset);
  };

  const handleClick = async () => {
    if (busyRef.current || disabled) return;
    busyRef.current = true;
    const w = rootRef.current?.offsetWidth ?? 240;
    setGeo({ w, rig: Math.min(w, MAX_RIG) });
    setPhase('saving');
    setAnnounce(`Saving ${noun}…`);
    const started = performance.now();

    let result: BillSubmitResult;
    try {
      result = await onSubmit();
    } catch (e) {
      if (!mounted.current) return;
      reset();
      onError?.(e);
      return;
    }
    if (!mounted.current) return;
    if (result === false) {
      reset();
      return;
    }

    const no = (result && result.billNumber) || billNumber;
    setShownNo(no);
    // Let the morph finish even when the server answers instantly.
    const left = MORPH_MS - (performance.now() - started);
    if (!reduced && left > 0) await wait(left);
    setAnnounce(no ? `${doneTitle}, bill number ${no}` : doneTitle);

    if (reduced) {
      setPhase('done');
      later(completeDelayMs, finish);
      return;
    }
    setPhase('loaded');
    await wait(NUMBER_SHOW_MS);
    setPhase('drive');
    await wait(DRIVE_MS);
    setPhase('done');
    later(completeDelayMs, finish);
  };

  const active = phase !== 'idle';
  const truck = active && !reduced; // truck layout in effect
  const moving = phase === 'drive' || phase === 'done';
  const isDisabled = disabled && !active;
  const rig = geo.rig;

  // Label row — rendered twice: an invisible in-flow copy sizes the button,
  // the visible copy sits absolutely on top and fades out.
  const labelRow = (
    <>
      <Icon sx={{ fontSize: 22, flexShrink: 0 }} />
      <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{text}</Box>
      <Box component="span" sx={{ width: '1px', height: 18, bgcolor: 'currentColor', opacity: 0.4, flexShrink: 0 }} />
      <Box component="span" sx={{ whiteSpace: 'nowrap', opacity: isDisabled ? 1 : 0.82 }}>{amount}</Box>
    </>
  );
  const rowSx = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1.25,
    px: '20px',
    height: H,
  } as const;

  // Truck parts fade + slide into place with small staggered delays.
  const partIn = (delay: number) => ({
    opacity: truck ? 1 : 0,
    transform: truck ? 'none' : 'translateX(6px)',
    transition: `opacity 220ms ease-out ${delay}ms, transform 260ms ease-out ${delay}ms`,
  });

  const wheel = (cx: number) => (
    <g className="btb-wheel">
      <circle cx={cx} cy={WHEEL_CY} r={WHEEL_R} fill={metal} />
      <circle cx={cx} cy={WHEEL_CY} r={2.6} fill={HUB} />
      <rect x={cx - 0.6} y={WHEEL_CY - 5} width={1.2} height={2.6} fill={HUB} />
    </g>
  );

  const card = (
    <Box
      sx={{
        position: 'absolute',
        inset: 0,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        px: 1.25,
        bgcolor: 'background.paper',
        border: 1,
        borderColor: 'divider',
        borderRadius: `${radius}px`,
        textAlign: 'left',
        lineHeight: 1.25,
        color: 'text.primary',
      }}
    >
      <Box sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: 'success.main', flexShrink: 0, display: 'grid', placeItems: 'center' }}>
        <svg width="24" height="24" viewBox="0 0 28 28" aria-hidden>
          {/* Animated via sx so Emotion injects the keyframes. */}
          <Box
            component="path"
            d="M8 14.5 L12.2 18.6 L20.5 10"
            fill="none"
            stroke="#fff"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="20"
            sx={reduced ? { strokeDashoffset: 0 } : { strokeDashoffset: 20, animation: `${draw} 380ms ease-out 450ms forwards` }}
          />
        </svg>
      </Box>
      <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
        <Box sx={{ fontSize: '0.85rem', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {doneTitle}
        </Box>
        {subtext && (
          <Box sx={{ fontSize: '0.72rem', fontWeight: 500, color: 'text.secondary', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {subtext}
          </Box>
        )}
      </Box>
      {shownNo && (
        <Box sx={{ textAlign: 'right', flexShrink: 0, maxWidth: '45%' }}>
          <Box sx={{ fontSize: '0.58rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>
            Bill no.
          </Box>
          <Box sx={{ fontSize: '0.8rem', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            #{shownNo}
          </Box>
        </Box>
      )}
    </Box>
  );

  return (
    <Tooltip title={isDisabled && disabledReason ? disabledReason : ''} arrow>
      {/* Span wrapper so the tooltip still works on a disabled button. */}
      <Box component="span" sx={[{ position: 'relative', display: fullWidth ? 'flex' : 'inline-flex', width: fullWidth ? '100%' : undefined, minWidth: 240 }, ...(Array.isArray(sx) ? sx : [sx])]}>
        <ButtonBase
          ref={rootRef}
          type="button"
          disableRipple
          disableTouchRipple
          disabled={isDisabled}
          onClick={handleClick}
          aria-label={`${text}, ${amount}`}
          aria-busy={active && phase !== 'done'}
          aria-disabled={isDisabled || active}
          sx={{
            ...theme.typography.button,
            fontSize: '1.05rem',
            position: 'relative',
            isolation: 'isolate',
            flex: '1 1 auto',
            minWidth: 240,
            height: H,
            borderRadius: `${radius}px`,
            overflow: 'hidden',
            color: isDisabled ? theme.palette.action.disabled : ink,
            cursor: active ? 'default' : 'pointer',
            '&.Mui-focusVisible': { outline: `2px solid ${base}`, outlineOffset: 2 },
            ...(!active && !isDisabled && { '&:hover .btb-body': { bgcolor: hover } }),
            '& .btb-wheel': { transformBox: 'fill-box', transformOrigin: 'center' },
            ...(moving && { '& .btb-wheel': { transformBox: 'fill-box', transformOrigin: 'center', animation: `${spin} 0.32s linear infinite` } }),
          }}
        >
          {/* In-flow sizer: keeps the width stable while the label fades out. */}
          <Box aria-hidden sx={{ ...rowSx, visibility: 'hidden' }}>{labelRow}</Box>

          {/* Confirmation card, uncovered behind the truck. */}
          {active && (phase === 'done' || (!reduced && moving)) && (
            <Box aria-hidden sx={{ position: 'absolute', inset: 0, zIndex: reduced ? 3 : 0 }}>
              {reduced ? (
                <Box sx={{ position: 'absolute', inset: 0, animation: `${fadeIn} 250ms ease-out both` }}>{card}</Box>
              ) : (
                <Box
                  sx={{
                    position: 'absolute', top: 0, bottom: 0, left: '-100%', right: 0, overflow: 'hidden',
                    transform: 'translateX(-50%)',
                    animation: `${mask} ${DRIVE_MS}ms ${EASE} forwards`,
                  }}
                >
                  <Box
                    sx={{
                      position: 'absolute', top: 0, bottom: 0, left: '50%', right: 0,
                      transform: 'translateX(100%)',
                      animation: `${unmask} ${DRIVE_MS}ms ${EASE} forwards`,
                    }}
                  >
                    {card}
                  </Box>
                </Box>
              )}
            </Box>
          )}

          {/* Truck: the button body becomes the trailer. Keyed so a reset remounts it. */}
          <Box
            key={runId}
            aria-hidden
            sx={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              ...(moving && !reduced && { animation: `${drive} ${DRIVE_MS}ms ${EASE} forwards` }),
            }}
          >
            {/* Rear wheels (don't bounce) */}
            <Box component="svg" viewBox={`0 0 28 ${H}`} sx={{ position: 'absolute', width: '28px', height: H, left: 18, top: 0, ...partIn(200) }}>
              {wheel(6)}
              {wheel(21)}
            </Box>
            {/* Front wheel */}
            <Box component="svg" viewBox={`0 0 ${CAB_W} ${H}`} sx={{ position: 'absolute', width: CAB_W, height: H, left: rig - CAB_W - CAB_RIGHT, top: 0, ...partIn(200) }}>
              {wheel(30)}
            </Box>
            {/* Soft ground shadow */}
            <Box
              sx={{
                position: 'absolute', left: 6, width: Math.max(0, rig - 8), bottom: 3, height: 6, borderRadius: '50%',
                background: 'radial-gradient(ellipse at center, rgba(0,0,0,0.22), rgba(0,0,0,0) 70%)',
                ...partIn(220),
              }}
            />

            {/* Bouncing part: chassis, trailer, cab */}
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                ...(truck && phase !== 'drive' && phase !== 'done' && {
                  animation: `${bounce} 180ms ease-in-out ${MORPH_MS}ms infinite alternate`,
                }),
              }}
            >
              <Box sx={{ position: 'absolute', left: 8, width: Math.max(0, rig - 12), bottom: 15, height: 3, borderRadius: 2, bgcolor: metal, ...partIn(120) }} />

              {/* Body → trailer */}
              <Box
                className="btb-body"
                sx={{
                  position: 'absolute',
                  bgcolor: isDisabled ? theme.palette.action.disabledBackground : base,
                  overflow: 'hidden',
                  transition: `top ${MORPH_MS}ms ease, bottom ${MORPH_MS}ms ease, left ${MORPH_MS}ms ease, right ${MORPH_MS}ms ease, border-radius ${MORPH_MS}ms ease, background-color 150ms`,
                  ...(truck
                    ? { top: TRAILER_TOP, bottom: TRAILER_BOTTOM, left: TRAILER_LEFT, right: geo.w - rig + TRAILER_RIGHT, borderRadius: '6px' }
                    : { top: 0, bottom: 0, left: 0, right: 0, borderRadius: `${radius}px` }),
                }}
              >
                {/* Amber stripe */}
                <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 4, height: 2, bgcolor: 'warning.main', opacity: truck ? 1 : 0, transition: 'opacity 200ms ease 200ms' }} />
                {/* SAVING… / bill number */}
                <Box
                  sx={{
                    position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    px: 0.75, color: ink, fontSize: 11, fontWeight: 800, letterSpacing: '0.1em', lineHeight: 1,
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    opacity: truck ? 1 : 0, transition: 'opacity 180ms ease 250ms',
                  }}
                >
                  {phase === 'saving' ? 'SAVING…' : shownNo ? `#${shownNo}` : 'SAVED'}
                </Box>
              </Box>

              {/* Cab: pinned to the rig's right edge */}
              <Box component="svg" viewBox={`0 0 ${CAB_W} ${H}`} sx={{ position: 'absolute', width: CAB_W, height: H, left: rig - CAB_W - CAB_RIGHT, top: 0, ...partIn(160) }}>
                <path d="M2 39 L2 16 Q2 12 6 12 L24 12 Q27 12 29 15 L37 26 L41 27 Q44 28 44 31 L44 39 Z" fill={CAB_CREAM} stroke="rgba(0,0,0,0.14)" strokeWidth="0.8" />
                <path d="M25 15.5 L28 15.5 L35 25.5 L25 25.5 Z" fill={alpha(theme.palette.info.main, 0.55)} />
                <path d="M21 28 L21 37" stroke="rgba(0,0,0,0.15)" strokeWidth="1" />
                <rect x="40.5" y="30" width="3" height="3" rx="1" fill={theme.palette.warning.main} />
                <rect x="37" y="37" width="7" height="2.5" rx="1" fill={metal} />
              </Box>
            </Box>
          </Box>

          {/* Visible label (or the reduced-motion spinner) */}
          <Box
            aria-hidden
            sx={{
              ...rowSx,
              position: 'absolute',
              inset: 0,
              zIndex: 2,
              pointerEvents: 'none',
              opacity: (reduced ? phase === 'done' : active) ? 0 : 1,
              transition: 'opacity 150ms ease',
            }}
          >
            {reduced && active ? (
              <>
                <CircularProgress size={18} color="inherit" thickness={5} />
                <span>Saving…</span>
              </>
            ) : (
              labelRow
            )}
          </Box>
        </ButtonBase>

        <Box
          component="span"
          aria-live="polite"
          sx={{ position: 'absolute', width: '1px', height: '1px', p: 0, m: '-1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }}
        >
          {announce}
        </Box>
      </Box>
    </Tooltip>
  );
}
