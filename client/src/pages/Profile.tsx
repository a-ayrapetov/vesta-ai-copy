import React, { useEffect, useRef, useState } from 'react';
import { Camera, Ruler, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AffiliateDisclosure } from '@/components/fashion/AffiliateDisclosure';
import { useCart, formatPrice } from '@/hooks/useCart';
import { measureBodyPhoto } from '@/lib/bodyPhoto';
import { PhotoMeasureError } from '@shared/photoMeasure';
import { useToast } from '@/hooks/use-toast';
import {
  useFitPicks,
  useFitProfile,
  type FitProfile,
} from '@/hooks/useFitProfile';
import {
  BODY_SHAPES,
  SHAPE_LABELS,
  SHAPE_SUMMARIES,
  type BodyShape,
  type FitPreference,
  type ProfileAudience,
  type VerticalProportion,
} from '@shared/bodyProfile';

type Unit = 'cm' | 'in';
const CM_PER_INCH = 2.54;

const selectClass =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const CATEGORY_FILTERS = [
  { value: '', label: 'All' },
  { value: 'top', label: 'Tops' },
  { value: 'bottom', label: 'Bottoms' },
  { value: 'dress', label: 'Dresses' },
  { value: 'outerwear', label: 'Jackets & coats' },
];

/** Text a number field shows for a stored centimetre value. */
function show(cm: number | null | undefined, unit: Unit): string {
  if (cm == null) return '';
  return String(unit === 'cm' ? Math.round(cm * 10) / 10 : Math.round((cm / CM_PER_INCH) * 10) / 10);
}

/** Centimetres from what was typed, or undefined when the field is empty or not a number. */
function toCm(text: string, unit: Unit): number | undefined {
  const n = parseFloat(text.replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round((unit === 'cm' ? n : n * CM_PER_INCH) * 10) / 10;
}

function sourceLine(profile: FitProfile): string {
  if (profile.source === 'photo') {
    return `Read from your photo${profile.confidence ? ` (${profile.confidence} confidence)` : ''}. The photo was not saved.`;
  }
  if (profile.source === 'measurements') return 'Worked out from your measurements.';
  return 'Chosen by you.';
}

export default function Profile() {
  const { profile, isLoading, isError, save, remove } = useFitProfile();
  const { addItem } = useCart();
  const { toast } = useToast();

  const [unit, setUnit] = useState<Unit>('cm');
  const [audience, setAudience] = useState<ProfileAudience>('any');
  const [height, setHeight] = useState('');
  const [bust, setBust] = useState('');
  const [waist, setWaist] = useState('');
  const [hips, setHips] = useState('');
  const [shape, setShape] = useState<BodyShape | ''>('');
  const [proportion, setProportion] = useState<VerticalProportion | ''>('');
  const [preference, setPreference] = useState<FitPreference | ''>('');
  const [category, setCategory] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState('details');
  const [reading, setReading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoNote, setPhotoNote] = useState('');

  /** Switch units and convert what is already typed. */
  const changeUnit = (next: Unit) => {
    const convert = (text: string) => show(toCm(text, unit), next);
    setHeight(convert(height));
    setBust(convert(bust));
    setWaist(convert(waist));
    setHips(convert(hips));
    setUnit(next);
  };

  // Fill the form from the saved profile (and again after a photo check or unit switch)
  useEffect(() => {
    if (!profile) return;
    setAudience(profile.audience);
    setHeight(show(profile.heightCm, unit));
    setBust(show(profile.measurements.bust, unit));
    setWaist(show(profile.measurements.waist, unit));
    setHips(show(profile.measurements.hips, unit));
    // Only pre-select a shape the shopper chose or a photo found; a computed one stays "work it out"
    setShape(profile.source === 'measurements' ? '' : profile.shape ?? '');
    setProportion(profile.verticalProportion ?? '');
    setPreference(profile.fitPreference ?? '');
    // Units are converted by changeUnit; refilling here would wipe unsaved typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const picks = useFitPicks(category, Boolean(profile));

  const onSave = (event: React.FormEvent) => {
    event.preventDefault();
    const measurements = {
      ...(toCm(bust, unit) ? { bust: toCm(bust, unit) } : {}),
      ...(toCm(waist, unit) ? { waist: toCm(waist, unit) } : {}),
      ...(toCm(hips, unit) ? { hips: toCm(hips, unit) } : {}),
    };
    save.mutate(
      {
        audience,
        heightCm: toCm(height, unit) ?? null,
        measurements,
        shape: shape || null,
        verticalProportion: proportion || null,
        fitPreference: preference || null,
      },
      {
        onSuccess: ({ profile: saved }) => {
          setPhotoNote('');
          toast({
            title: saved.shape ? 'Fit profile saved' : 'Saved, but the shape is still unknown',
            description: saved.shape
              ? undefined
              : 'Add bust/chest, waist and hips, or pick a shape, to get picks by cut.',
          });
        },
        onError: (error) =>
          toast({ title: 'Could not save', description: error.message, variant: 'destructive' }),
      },
    );
  };

  const onPhoto = async () => {
    setPhotoError('');
    const file = fileRef.current?.files?.[0];
    const heightCm = toCm(height, unit);
    if (!file) return setPhotoError('Choose a photo first.');
    if (!heightCm || heightCm < 120 || heightCm > 230) {
      return setPhotoError(`Enter your height in ${unit === 'cm' ? 'centimetres' : 'inches'} first. The photo is measured against it.`);
    }
    setReading(true);
    try {
      const m = await measureBodyPhoto(file, heightCm, audience);
      setBust(show(m.bust, unit));
      setWaist(show(m.waist, unit));
      setHips(show(m.hips, unit));
      setShape('');
      setPhotoNote(`Read from your photo: these are estimates. ${m.note} Then press Save.`);
      setTab('details');
    } catch (error) {
      console.error('Body photo:', error);
      setPhotoError(
        error instanceof PhotoMeasureError
          ? error.message
          : 'This browser could not read the photo. Use a JPEG, PNG or WebP, or enter your measurements.',
      );
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="container mx-auto p-4 max-w-3xl">
      <h1 className="text-2xl font-bold mb-2">My Fit</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Tell Vesta about your proportions and it picks cuts that suit you, here and in chat.
        These are starting points, not rules: wear what you like.
      </p>

      {isError && (
        <p role="alert" className="text-sm text-red-600 mb-4">
          Could not load your fit profile. Check that the server is running and reload.
        </p>
      )}

      {profile && (
        <Card className="mb-6">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold">
                {profile.shapeLabel ?? 'Shape not set yet'}
                {profile.heightBandLabel ? ` · ${profile.heightBandLabel}` : ''}
              </h2>
              {profile.shapeSummary && (
                <p className="text-sm text-muted-foreground mt-1">{profile.shapeSummary}</p>
              )}
              <p className="text-xs text-muted-foreground mt-1">{sourceLine(profile)}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => toast({ title: 'Fit profile deleted' }),
                  onError: (error) =>
                    toast({ title: 'Could not delete', description: error.message, variant: 'destructive' }),
                })
              }
            >
              <Trash2 className="w-4 h-4 mr-1" aria-hidden="true" />
              Delete
            </Button>
          </CardHeader>
          <CardContent>
            {profile.observation && <p className="text-sm mb-3">{profile.observation}</p>}
            {profile.guidelines.length > 0 ? (
              <ul className="list-disc pl-5 space-y-1 text-sm">
                {profile.guidelines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Add your measurements or pick a shape below to get cut suggestions.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="mb-6">
        <CardHeader>
          <h2 className="text-lg font-semibold">{profile ? 'Update your fit' : 'Set up your fit'}</h2>
        </CardHeader>
        <CardContent>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-4">
              <TabsTrigger value="details">
                <Ruler className="w-4 h-4 mr-1" aria-hidden="true" />
                Enter details
              </TabsTrigger>
              <TabsTrigger value="photo">
                <Camera className="w-4 h-4 mr-1" aria-hidden="true" />
                Use a photo
              </TabsTrigger>
            </TabsList>

            <TabsContent value="details">
              <form onSubmit={onSave} className="space-y-4">
                {photoNote && (
                  <p role="status" className="text-sm rounded-md border border-emerald-300 bg-emerald-50 text-emerald-950 p-3">
                    {photoNote}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="fit-audience">Shopping for</Label>
                    <select
                      id="fit-audience"
                      className={selectClass}
                      value={audience}
                      onChange={(e) => setAudience(e.target.value as ProfileAudience)}
                    >
                      <option value="any">Everything</option>
                      <option value="feminine">Women's</option>
                      <option value="masculine">Men's</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="fit-unit">Units</Label>
                    <select
                      id="fit-unit"
                      className={selectClass}
                      value={unit}
                      onChange={(e) => changeUnit(e.target.value as Unit)}
                    >
                      <option value="cm">Centimetres</option>
                      <option value="in">Inches</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {[
                    { id: 'fit-height', label: 'Height', value: height, set: setHeight },
                    { id: 'fit-bust', label: 'Bust / chest', value: bust, set: setBust },
                    { id: 'fit-waist', label: 'Waist', value: waist, set: setWaist },
                    { id: 'fit-hips', label: 'Hips', value: hips, set: setHips },
                  ].map((field) => (
                    <div key={field.id}>
                      <Label htmlFor={field.id}>
                        {field.label} ({unit})
                      </Label>
                      <Input
                        id={field.id}
                        inputMode="decimal"
                        value={field.value}
                        onChange={(e) => field.set(e.target.value)}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Measure around the fullest part of the bust or chest, the narrowest part of the
                  waist and the fullest part of the hips. All four are optional.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <Label htmlFor="fit-shape">Body shape</Label>
                    <select
                      id="fit-shape"
                      className={selectClass}
                      value={shape}
                      onChange={(e) => setShape(e.target.value as BodyShape | '')}
                    >
                      <option value="">Work it out from my measurements</option>
                      {BODY_SHAPES.map((s) => (
                        <option key={s} value={s}>
                          {SHAPE_LABELS[s]}
                        </option>
                      ))}
                    </select>
                    {shape && (
                      <p className="text-xs text-muted-foreground mt-1">{SHAPE_SUMMARIES[shape]}</p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor="fit-proportion">Proportion</Label>
                    <select
                      id="fit-proportion"
                      className={selectClass}
                      value={proportion}
                      onChange={(e) => setProportion(e.target.value as VerticalProportion | '')}
                    >
                      <option value="">Not sure</option>
                      <option value="balanced">Balanced</option>
                      <option value="long_torso">Longer torso</option>
                      <option value="long_legs">Longer legs</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="fit-preference">Fit I like</Label>
                    <select
                      id="fit-preference"
                      className={selectClass}
                      value={preference}
                      onChange={(e) => setPreference(e.target.value as FitPreference | '')}
                    >
                      <option value="">No preference</option>
                      <option value="fitted">Fitted / tailored</option>
                      <option value="regular">Regular</option>
                      <option value="relaxed">Relaxed / oversized</option>
                    </select>
                  </div>
                </div>

                <Button type="submit" disabled={save.isPending}>
                  {save.isPending ? 'Saving…' : 'Save fit profile'}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="photo">
              <div className="space-y-4">
                <p className="text-sm">
                  Stand facing the camera, head to feet in the picture, arms a little away from your
                  sides, nothing in your hands. Fitted clothes and a plain background work best.
                </p>
                <p className="text-sm text-muted-foreground">
                  Your photo stays on this device. It is read here in your browser and never uploaded.
                </p>
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label htmlFor="photo-height">Height ({unit})</Label>
                    <Input id="photo-height" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="photo-unit">Units</Label>
                    <select id="photo-unit" className={selectClass} value={unit} onChange={(e) => changeUnit(e.target.value as Unit)}>
                      <option value="cm">Centimetres</option>
                      <option value="in">Inches</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="photo-audience">Shopping for</Label>
                    <select id="photo-audience" className={selectClass} value={audience} onChange={(e) => setAudience(e.target.value as ProfileAudience)}>
                      <option value="any">Everything</option>
                      <option value="feminine">Women's</option>
                      <option value="masculine">Men's</option>
                    </select>
                  </div>
                </div>
                <div>
                  <Label htmlFor="fit-photo">Photo (JPEG, PNG or WebP)</Label>
                  <Input
                    id="fit-photo"
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={() => setPhotoError('')}
                  />
                </div>
                <Button type="button" onClick={onPhoto} disabled={reading}>
                  {reading ? 'Reading photo… (first time takes longer)' : 'Check my photo'}
                </Button>
                {photoError && (
                  <p role="alert" className="text-sm font-medium text-red-600">
                    {photoError}
                  </p>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {profile && (
        <section aria-labelledby="fit-picks-heading">
          <h2 id="fit-picks-heading" className="text-lg font-semibold mb-2">
            Picked for your fit
          </h2>
          <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Filter picks by category">
            {CATEGORY_FILTERS.map((filter) => (
              <Button
                key={filter.value || 'all'}
                type="button"
                size="sm"
                variant={category === filter.value ? 'default' : 'outline'}
                aria-pressed={category === filter.value}
                onClick={() => setCategory(filter.value)}
              >
                {filter.label}
              </Button>
            ))}
          </div>

          {picks.isLoading && <p className="text-sm text-muted-foreground">Finding pieces…</p>}
          {picks.isError && (
            <p role="alert" className="text-sm text-red-600">
              Could not load picks. Try again.
            </p>
          )}
          {picks.data && picks.data.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {profile.guidelines.length === 0
                ? 'Add measurements or pick a shape to see picks.'
                : 'No store pieces matched these cuts just now. The guidelines above still apply.'}
            </p>
          )}

          {picks.data && picks.data.length > 0 && (
            <>
              <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {picks.data.map((pick) => (
                  <li key={pick.id} className="rounded-lg border bg-white p-2 flex flex-col">
                    <img
                      src={pick.imageUrl}
                      alt={pick.name}
                      loading="lazy"
                      className="w-full h-36 object-cover rounded-md bg-gray-100"
                    />
                    <p className="text-sm font-semibold mt-2">{pick.name}</p>
                    <p className="text-sm">
                      {formatPrice(pick.priceCents, pick.currency)}
                      {pick.merchant ? <span className="text-muted-foreground"> at {pick.merchant}</span> : null}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 flex-1">{pick.fitNote}</p>
                    {pick.source === 'shop' && (
                      <a
                        className="mt-2 rounded-md bg-primary px-3 py-2 text-center text-sm font-medium text-white hover:opacity-90"
                        href={pick.affiliateUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Buy at store
                      </a>
                    )}
                    {pick.productId && (
                      <div className="flex flex-col gap-1 mt-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={addItem.isPending}
                          onClick={() => addItem.mutate(pick.productId!)}
                        >
                          Add to bag
                        </Button>
                        <a
                          className="text-xs text-center text-primary underline"
                          href={`/api/go/${pick.productId}?source=fit`}
                          target="_blank"
                          rel="sponsored noopener noreferrer"
                        >
                          View at merchant
                        </a>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {picks.data.some((p) => p.productId) && <AffiliateDisclosure className="mt-3" />}
            </>
          )}
        </section>
      )}

      {!profile && !isLoading && !isError && (
        <p className="text-sm text-muted-foreground">
          Once you save a profile, pieces picked for your fit appear here, and chat uses it too.
        </p>
      )}
    </div>
  );
}
