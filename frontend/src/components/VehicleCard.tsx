import { useRef, useState } from 'react';
import type { Vehicle, PricingPackage } from '../types';
import { Card, Badge } from './index';
import { motion } from 'motion/react';
import { Check, Car, ChevronLeft, ChevronRight } from 'lucide-react';
import { money } from '../lib/booking';

interface VehicleCardProps {
  vehicle: Vehicle;
  isSelected: boolean;
  onSelect: (vehicle: Vehicle) => void;
}

export function VehicleCard({ vehicle, isSelected, onSelect }: VehicleCardProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(vehicle);
    }
  };
  const rawImages = [...new Set([...(vehicle.imageUrls || []), vehicle.imageUrl].filter(Boolean) as string[])];
  const images = rawImages.length ? rawImages : (vehicle.id === 'v1' ? ['/vehicle.webp'] : []);
  const [photoIdx, setPhotoIdx] = useState(0);
  const touchX = useRef<number | null>(null);
  const idx = images.length ? Math.min(photoIdx, images.length - 1) : 0;
  const stepPhoto = (dir: number) => setPhotoIdx((i) => (i + dir + images.length) % images.length);
  const chips = [
    vehicle.seats ? `${vehicle.seats} seats` : '',
    vehicle.transmission || '',
    vehicle.fuelType || '',
    ...(Array.isArray(vehicle.features) ? vehicle.features : vehicle.features ? [String(vehicle.features)] : []),
  ].filter(Boolean);

  return (
    <motion.div className="vehicle-card-wrap" whileTap={{ scale: 0.99 }} transition={{ duration: 0.15 }} style={{ minHeight: '96px', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
      <Card
        className={`vehicle-card cursor-pointer ${isSelected ? 'vehicle-card--selected' : ''}`}
        onClick={() => onSelect(vehicle)}
        onKeyDown={handleKeyDown}
        tabIndex={0}
        role="radio"
        aria-checked={isSelected}
        aria-label={`${vehicle.name} - Bds$${vehicle.rate} per day`}
        style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', minHeight: '96px', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', padding: 'var(--space-3)', overflow: 'hidden' }}
      >
        <div
          className="vehicle-image-container"
          style={{
            backgroundColor: 'var(--color-background)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: '88px', height: '72px', aspectRatio: '11 / 9', flex: '0 0 88px', overflow: 'hidden',
            border: '2px solid var(--color-charcoal)', position: 'relative', touchAction: 'pan-y',
          }}
          onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (touchX.current === null || images.length < 2) return;
            const dx = e.changedTouches[0].clientX - touchX.current;
            touchX.current = null;
            if (Math.abs(dx) > 24) stepPhoto(dx < 0 ? 1 : -1);
          }}
        >
          {images.length ? (
            <img src={images[idx]} alt={`${vehicle.name} rental car${images.length > 1 ? `, photo ${idx + 1} of ${images.length}` : ''}`} width={88} height={72} loading="lazy" decoding="async" draggable={false}
              style={{ width: '88px', height: '72px', objectFit: 'cover', display: 'block' }} />
          ) : (
            <Car size={30} aria-hidden="true" />
          )}
          {images.length > 1 && (
            <>
              <button type="button" aria-label={`Previous photo of ${vehicle.name}`}
                onClick={(e) => { e.stopPropagation(); stepPhoto(-1); }}
                style={{ position: 'absolute', left: 0, top: '50%', transform: 'translateY(-50%)', width: '18px', height: '28px', padding: 0, border: 'none', background: 'rgba(0,0,0,0.45)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <button type="button" aria-label={`Next photo of ${vehicle.name}`}
                onClick={(e) => { e.stopPropagation(); stepPhoto(1); }}
                style={{ position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', width: '18px', height: '28px', padding: 0, border: 'none', background: 'rgba(0,0,0,0.45)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
              <div aria-hidden="true" style={{ position: 'absolute', bottom: '3px', left: 0, right: 0, display: 'flex', justifyContent: 'center', gap: '3px', pointerEvents: 'none' }}>
                {images.map((_, i) => (
                  <span key={i} style={{ width: '5px', height: '5px', borderRadius: '50%', background: i === idx ? '#fff' : 'rgba(255,255,255,0.45)', boxShadow: '0 0 2px rgba(0,0,0,0.6)' }} />
                ))}
              </div>
            </>
          )}
        </div>
        <div className="vehicle-card__body" style={{ flex: '1 1 auto', minWidth: 0, maxWidth: '100%' }}>
          <div className="vehicle-card__head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 'var(--space-2)', minWidth: 0, maxWidth: '100%' }}>
            <h3 className="text-sm font-extrabold text-uppercase" style={{ margin: 0, flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.25 }}>{vehicle.name}</h3>
            <p className="vehicle-price font-extrabold text-bau-yellow-accessible" style={{ margin: 0, whiteSpace: 'nowrap', flex: '0 0 auto' }}
              aria-label={`${vehicle.rate} Barbados dollars per day`}>
              Bds${vehicle.rate}<span className="text-xs font-normal text-bau-gray">/day</span>
            </p>
          </div>
          <p className="text-xs text-bau-gray" style={{ margin: '2px 0 0', lineHeight: '16px', overflowWrap: 'anywhere' }}>
            {vehicle.description || '\u00a0'}
          </p>
          <div className="vehicle-card__chips flex" style={{ marginTop: '6px', gap: '4px', minHeight: '24px', minWidth: 0, maxWidth: '100%', flexWrap: 'wrap' }}>
            {chips.slice(0, 3).map((chip, idx) => (
              <Badge key={idx} variant="secondary">{chip}</Badge>
            ))}
            {isSelected && (
              <Badge variant="secondary">
                <Check size={12} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '2px' }} />Selected
              </Badge>
            )}
          </div>
        </div>
      </Card>
    </motion.div>
  );
}

interface PricingBreakdownProps {
  vehicleName: string;
  totalDays: number;
  dailyRate: number;
  totalCost: number;
  packageLabel?: string;
}

export const PRICING_PACKAGES: PricingPackage[] = [
  { id: '2day', label: '2-Day Rental', days: 2, totalCost: 240, dailyRate: 120, description: '2 days at the standard daily rate — no package saving' },
  { id: '5day', label: 'Island Explorer', days: 5, totalCost: 460, dailyRate: 92, description: '5 days — explore the whole island at your own pace' },
  { id: '7day', label: '7-Day Rental', days: 7, totalCost: 650, dailyRate: 92.86, description: '7 days for a full week. Note: the 5-day package is slightly cheaper per day.' },
];

interface PricingPackagesProps {
  packages: PricingPackage[];
  selectedId?: string;
  onSelect: (pkg: PricingPackage) => void;
  currentDays?: number;
  currentCost?: number;
}

export function PricingPackages({ packages, selectedId, onSelect, currentDays, currentCost }: PricingPackagesProps) {
  return (
    <div className="pricing-packages-grid grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }} role="radiogroup" aria-label="Pricing packages">
      {packages.map((pkg, index) => {
        const isSelected = selectedId === pkg.id;
        return (
          <motion.div
            key={pkg.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.1 }}
            whileHover={{ y: -4, boxShadow: '0 8px 24px rgba(0, 0, 0, 0.12)' }}
            whileTap={{ scale: 0.98 }}
          >
            <Card
        className={`pricing-package-card cursor-pointer transition-fast ${pkg.id === '5day' && !isSelected ? 'border-4 border-bau-yellow ' : ''}${
                isSelected ? 'border-4 border-bau-yellow bg-bau-off-white' : ''
              }`}
              onClick={() => onSelect(pkg)}
              onKeyDown={(e: React.KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(pkg);
                }
              }}
              tabIndex={0}
              role="radio"
              aria-checked={isSelected}
              aria-label={`${pkg.label} - ${pkg.days} days, Bds$${pkg.totalCost} total`}
              style={{ padding: 'var(--space-4)', textAlign: 'center' }}
            >
              {pkg.totalCost < pkg.days * 120 && <p className="text-xs font-extrabold text-uppercase mb-sm" style={{ background: 'var(--color-yellow)', color: 'var(--color-black)', display: 'inline-block', padding: '2px 8px' }}>{pkg.id === '5day' ? 'Best value · ' : ''}Save Bds${pkg.days * 120 - pkg.totalCost}</p>}
              <p className="text-sm font-bold text-uppercase mb-sm" style={{ letterSpacing: '0.05em' }}>{pkg.label}</p>
              <p className="text-3xl font-extrabold text-bau-yellow-accessible mb-sm">Bds${pkg.totalCost}</p>
              <p className="text-xs text-bau-gray mb-md">Bds${pkg.dailyRate.toFixed(2)}/day &middot; {pkg.days} days</p><p className="text-xs font-semibold mb-md">{currentDays ? 'Tap to set your return date to this duration' : 'Tap to select this duration, then choose dates'}</p>
              {currentDays !== undefined && currentCost !== undefined && (
                <p className="text-xs font-semibold mb-md">
                  {pkg.days === currentDays
                    ? 'Matches your current trip'
                    : `${pkg.days > currentDays ? `+${pkg.days - currentDays}` : pkg.days - currentDays} day${Math.abs(pkg.days - currentDays) === 1 ? '' : 's'} vs your trip · ${pkg.totalCost >= currentCost ? `Bds$${pkg.totalCost - currentCost} more` : `saves Bds$${currentCost - pkg.totalCost}`} overall`}
                  {pkg.totalCost < pkg.days * 120 ? ` · saves Bds$${pkg.days * 120 - pkg.totalCost} vs standard rate` : ''}
                </p>
              )}
              <p className="text-xs text-bau-gray">{pkg.description}</p>
              {isSelected && (
                <motion.div 
                  className="mt-md pt-md border-t-2 border-bau-black"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  transition={{ duration: 0.2 }}
                >
<p className="text-sm font-bold text-bau-yellow-accessible text-uppercase"><Check size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Selected</p>
                </motion.div>
              )}
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}

export function PricingBreakdown({
  vehicleName,
  totalDays,
  dailyRate,
  totalCost,
  packageLabel,
}: PricingBreakdownProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
    >
      <Card className="bg-bau-off-white border-4 border-bau-yellow" aria-labelledby="pricing-summary-heading">
        <h4 id="pricing-summary-heading" className="text-lg font-bold text-uppercase mb-lg">Pricing Summary</h4>
        
        <div className="space-y-md mb-lg">
          <motion.div 
            className="flex justify-between text-base"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3, delay: 0.1 }}
          >
            <span className="font-semibold">Vehicle:</span>
            <span className="font-bold">{vehicleName}</span>
          </motion.div>
          <motion.div 
            className="flex justify-between text-base"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3, delay: 0.2 }}
          >
            <span className="font-semibold">Rental days:</span>
            <span className="font-bold">{totalDays} day{totalDays === 1 ? '' : 's'}</span>
          </motion.div>
          <motion.div 
            className="flex justify-between text-base"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3, delay: 0.3 }}
          >
            <span className="font-semibold">Rate:</span>
            <span className="font-bold">Bds${dailyRate}/day</span>
          </motion.div>
        </div>
      
      <hr className="divider" />
      
      <motion.div 
        className="flex justify-between text-xl"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4, delay: 0.4 }}
      >
        <span className="font-extrabold text-uppercase">Total:</span>
        <span className="font-extrabold text-bau-yellow-accessible text-2xl" aria-label={`Total ${totalCost} Barbados dollars`}>Bds${totalCost}</span>
      </motion.div>
      {packageLabel && <p className="text-sm font-semibold mt-md">Package applied: {packageLabel}</p>}
      <p className="text-sm mt-md">Pay at pick-up — cash or card accepted. No card is taken online.</p>
      <p className="text-sm text-bau-gray mt-md">
        {packageLabel
          ? `${totalDays} rental day${totalDays === 1 ? '' : 's'} at the ${packageLabel} package price = ${money(totalCost)} (standard rate ${money(dailyRate)}/day).`
          : `${totalDays} day${totalDays === 1 ? '' : 's'} × ${money(dailyRate)}/day = ${money(totalCost)}.`}{' '}
        Rental days are counted in 24-hour periods from your pickup time:
        a same-day return is 1 day, exactly 24 hours is 1 day, and going
        past 24 hours starts another rental day.
      </p>
    </Card>
    </motion.div>
  );
}
