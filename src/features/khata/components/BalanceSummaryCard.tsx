import { Box, ButtonBase, Typography } from '@mui/material';
import PictureAsPdfOutlinedIcon from '@mui/icons-material/PictureAsPdfOutlined';
import { KHATA } from '../khataTheme';
import { formatKhataAmount } from '../utils';

interface Props {
  give: number;
  get: number;
  onViewReports: () => void;
}

/** "You will give | You will get" card with the View Reports strip (dashboard). */
export default function BalanceSummaryCard({ give, get, onViewReports }: Props) {
  return (
    <Box sx={{ mx: 2, borderRadius: '14px', overflow: 'hidden', bgcolor: KHATA.surface, border: `1px solid ${KHATA.border}`, boxShadow: '0 1px 2px rgba(16,24,40,0.04), 0 6px 16px rgba(16,24,40,0.04)' }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', py: 1.75, position: 'relative' }}>
        <Box sx={{ position: 'absolute', left: '50%', top: 14, bottom: 14, width: '1px', bgcolor: KHATA.border }} />
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" sx={{ color: KHATA.muted }}>You will give</Typography>
          <Typography sx={{ fontSize: 20, fontWeight: 800, color: KHATA.green, mt: 0.25 }}>{formatKhataAmount(give)}</Typography>
        </Box>
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" sx={{ color: KHATA.muted }}>You will get</Typography>
          <Typography sx={{ fontSize: 20, fontWeight: 800, color: KHATA.red, mt: 0.25 }}>{formatKhataAmount(get)}</Typography>
        </Box>
      </Box>
      <ButtonBase
        onClick={onViewReports}
        sx={{ width: '100%', py: 1.25, bgcolor: KHATA.reportStrip, gap: 1, color: KHATA.blue, fontSize: 15, fontWeight: 700 }}
      >
        <PictureAsPdfOutlinedIcon sx={{ fontSize: 20 }} />
        View Reports
      </ButtonBase>
    </Box>
  );
}
