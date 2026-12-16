import { Input, Textarea } from './index';
import { Camera, Upload } from 'lucide-react';

interface PersonalInfoFormProps {
  data: {
    name: string;
    email: string;
    phone: string;
    address: string;
  };
  onChange: (field: string, value: string) => void;
  errors?: Record<string, string>;
}

export function PersonalInfoForm({ data, onChange, errors = {} }: PersonalInfoFormProps) {
  return (
    <div className="space-y-lg">
      <Input
        label="Full Name *"
        placeholder="e.g., John Smith"
        value={data.name}
        onChange={(e) => onChange('name', e.target.value)}
        error={errors.name}
      />
      
      <Input
        label="Email Address *"
        variant="email"
        placeholder="e.g., you@example.com"
        value={data.email}
        onChange={(e) => onChange('email', e.target.value)}
        error={errors.email}
      />
      
      <Input
        label="Phone Number *"
        variant="tel"
        placeholder="e.g., +1 (246) 555-0123"
        value={data.phone}
        onChange={(e) => onChange('phone', e.target.value)}
        error={errors.phone}
      />
      
      <Textarea
        label="Address"
        placeholder="Your home address"
        value={data.address}
        onChange={(e) => onChange('address', e.target.value)}
        rows={3}
      />
    </div>
  );
}

interface LicenseVerificationFormProps {
  scanStatus?: 'idle' | 'scanning' | 'success' | 'partial' | 'failed';
  data: {
    licenseNumber: string;
    licenseExpiry: string;
    licenseIssuer: string;
    licenseClass: string;
    dateOfBirth?: string;
    licenseIssueDate?: string;
    additionalDriverName?: string;
    additionalDriverLicenseNumber?: string;
    photoUrl?: string;
  };
  onChange: (field: string, value: string) => void;
  errors?: Record<string, string>;
  onPhotoCapture?: (file: File) => void;
}

export function LicenseVerificationForm({
  scanStatus = 'idle',
  data,
  onChange,
  errors = {},
  onPhotoCapture,
}: LicenseVerificationFormProps) {
  const showCamera = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return (
    <div className="space-y-lg">
      <div className="border-4 border-dashed border-bau-black rounded-lg p-2xl text-center">
        <p className="text-lg font-bold text-uppercase mb-lg"><Camera size={20} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} /> Licence Photo</p>
        <p className="text-sm text-bau-gray mb-lg">
          Upload a clear photo of the front of your driver's licence (JPG or PNG, up to 5 MB). We save the photo securely with your booking, then try to read the details from it. No photo handy? Enter the details manually below — a photo is still required before you can confirm. The photo is used to verify the driver and kept with the booking record; our Privacy Policy says licence photos are retained for 6 months after the rental and then deleted.
        </p>
        
        <div className="flex gap-md flex-wrap justify-center">
          <button
            type="button"
            onClick={() => {
              const input = document.createElement('input');
              input.type = 'file';
              input.accept = 'image/jpeg,image/png';
              input.setAttribute('aria-label', 'Upload a photo of your driver\'s licence');
              input.onchange = (e) => {
                const file = (e.target as HTMLInputElement).files?.[0];
                if (!file || !onPhotoCapture) return;
                const MAX_DIM = 1200;
                const img = new Image();
                const imageUrl = URL.createObjectURL(file);
                img.onload = () => {
                  const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
                  const canvas = document.createElement('canvas');
                  canvas.width = Math.round(img.width * scale);
                  canvas.height = Math.round(img.height * scale);
                  const ctx = canvas.getContext('2d');
                  if (!ctx) {
                    URL.revokeObjectURL(imageUrl);
                    onPhotoCapture(file);
                    onChange('photoUrl', URL.createObjectURL(file));
                    return;
                  }
                  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                  canvas.toBlob((blob) => {
                    if (blob) {
                      const compressed = new File([blob], file.name || 'license.jpg', { type: 'image/jpeg' });
                      onPhotoCapture(compressed);
                      onChange('photoUrl', URL.createObjectURL(compressed));
                    } else {
                      onPhotoCapture(file);
                      onChange('photoUrl', URL.createObjectURL(file));
                    }
                  }, 'image/jpeg', 0.7);
                  URL.revokeObjectURL(imageUrl);
                };
                img.onerror = () => {
                  URL.revokeObjectURL(imageUrl);
                  onPhotoCapture(file);
                };
                img.src = imageUrl;
              };
              input.click();
            }}
            className="btn btn-outline btn-lg"
          >
            <Upload size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Upload Photo
          </button>
          
          {showCamera && (<button
            type="button"
            onClick={async () => {
              try {
                const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
                const video = document.createElement('video');
                video.srcObject = stream;
                video.playsInline = true;
                video.autoplay = true;
                video.style.position = 'fixed';
                video.style.top = '0';
                video.style.left = '0';
                video.style.width = '100%';
                video.style.height = '100%';
                video.style.objectFit = 'cover';
                video.style.zIndex = '9999';
                video.style.backgroundColor = 'black';
                video.setAttribute('aria-label', 'Camera viewfinder for licence photo');
                document.body.appendChild(video);

                const captureBtn = document.createElement('button');
                captureBtn.textContent = 'Capture';
                captureBtn.className = 'btn btn-primary btn-lg camera-capture-btn';
                captureBtn.style.position = 'fixed';
                captureBtn.style.bottom = '40px';
                captureBtn.style.left = '50%';
                captureBtn.style.transform = 'translateX(-50%)';
                captureBtn.style.zIndex = '10000';
                captureBtn.setAttribute('aria-label', 'Capture photo from camera');
                document.body.appendChild(captureBtn);

                const cancelBtn = document.createElement('button');
                cancelBtn.textContent = 'Cancel';
                cancelBtn.className = 'btn btn-outline btn-lg camera-cancel-btn';
                cancelBtn.style.position = 'fixed';
                cancelBtn.style.bottom = '100px';
                cancelBtn.style.left = '50%';
                cancelBtn.style.transform = 'translateX(-50%)';
                cancelBtn.style.zIndex = '10000';
                cancelBtn.setAttribute('aria-label', 'Cancel camera capture');
                document.body.appendChild(cancelBtn);

                captureBtn.focus();

                const cleanup = () => {
                  stream.getTracks().forEach(t => t.stop());
                  video.remove();
                  captureBtn.remove();
                  cancelBtn.remove();
                };

                const handleEscape = (e: KeyboardEvent) => {
                  if (e.key === 'Escape') {
                    cleanup();
                    document.removeEventListener('keydown', handleEscape);
                  }
                };
                document.addEventListener('keydown', handleEscape);

                captureBtn.onclick = () => {
                  const MAX_DIM = 1200;
                  const srcW = video.videoWidth;
                  const srcH = video.videoHeight;
                  const scale = Math.min(1, MAX_DIM / Math.max(srcW, srcH));
                  const canvas = document.createElement('canvas');
                  canvas.width = Math.round(srcW * scale);
                  canvas.height = Math.round(srcH * scale);
                  const ctx = canvas.getContext('2d');
                  if (!ctx) { cleanup(); document.removeEventListener('keydown', handleEscape); return; }
                  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                  canvas.toBlob((blob) => {
                    if (blob) {
                      const file = new File([blob], 'license.jpg', { type: 'image/jpeg' });
                      const reader = new FileReader();
                      reader.onload = (e) => {
                        const dataUrl = e.target?.result as string;
                        onChange('photoUrl', dataUrl);
                        onPhotoCapture?.(file);
                      };
                      reader.readAsDataURL(file);
                    }
                    cleanup();
                    document.removeEventListener('keydown', handleEscape);
                  }, 'image/jpeg', 0.7);
                };

                cancelBtn.onclick = () => {
                  cleanup();
                  document.removeEventListener('keydown', handleEscape);
                };
              } catch (err) {
                console.warn('Camera access failed:', err);
              }
            }}
            className="btn btn-outline btn-lg"
          >
            <Camera size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Take Photo
          </button>)}
        </div>
        
        {data.photoUrl && (
          <div className="mt-lg">
            <img src={data.photoUrl} alt="Uploaded driver's licence photo" className="max-h-48 rounded-lg mx-auto border-2 border-bau-yellow" />
          </div>
        )}
      </div>

      <hr className="divider-dashed" />

      <p className="text-sm font-semibold text-uppercase text-bau-gray">
        {scanStatus === 'success'
          ? 'Review the details read from your licence'
          : scanStatus === 'partial'
            ? 'Check the details we could read — fill in anything missing'
            : scanStatus === 'failed'
              ? 'Enter your licence details manually'
              : 'Your licence details'}
      </p>

      <Input
        label="Licence Number *"
        placeholder="e.g., ABC123456"
        value={data.licenseNumber}
        onChange={(e) => onChange('licenseNumber', e.target.value)}
        error={errors.licenseNumber}
              />

      <Input
        label="Licence Expiry *"
        variant="date"
        value={data.licenseExpiry}
        onChange={(e) => onChange('licenseExpiry', e.target.value)}
        error={errors.licenseExpiry}
              />

      <Input
        label="Issuing Authority *"
        placeholder="e.g., Barbados Licensing Authority"
        value={data.licenseIssuer}
        onChange={(e) => onChange('licenseIssuer', e.target.value)}
        error={errors.licenseIssuer}
              />

      <Input
        label="Date of Birth *"
        variant="date"
        value={data.dateOfBirth || ''}
        onChange={(e) => onChange('dateOfBirth', e.target.value)}
              />

      <Input
        label="Licence Class"
        placeholder="e.g., B"
        value={data.licenseClass}
        onChange={(e) => onChange('licenseClass', e.target.value)}
              />

      <p className="text-sm text-bau-gray">Drivers must be at least 21 and have held a valid licence for at least one year.</p>

      <Input
        label="Licence Issue Date *"
        variant="date"
        value={data.licenseIssueDate || ''}
        onChange={(e) => onChange('licenseIssueDate', e.target.value)}
        error={errors.licenseIssueDate}
      />

      <hr className="divider-dashed" />
      <p className="text-sm font-semibold text-uppercase text-bau-gray">Additional driver (optional)</p>
      <Input
        label="Additional Driver Name"
        placeholder="Full name"
        value={data.additionalDriverName || ''}
        onChange={(e) => onChange('additionalDriverName', e.target.value)}
      />
      <Input
        label="Additional Driver Licence Number"
        placeholder="Licence number"
        value={data.additionalDriverLicenseNumber || ''}
        onChange={(e) => onChange('additionalDriverLicenseNumber', e.target.value)}
      />
      <p className="text-sm text-bau-gray">Only named drivers may drive. We may ask to see the additional driver's licence at pickup.</p>
    </div>
  );
}
