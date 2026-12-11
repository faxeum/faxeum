import { memo, useLayoutEffect, useRef, useState } from 'react';
import { bytesLabel, coordinates, type FieldGroup, type PhotoField } from '../../engine/photo/fields';
import { FORMATS, type PhotoReport } from '../../engine/photo/index';
import { WorldMap } from './map';

export interface CleanCopy {
  name: string;
  blob: Blob;
  crc: number;
}

export interface Card {
  key: number;
  name: string;
  size: number;
  /** A blob URL of the dropped file, for the preview. Revoked when the card goes. */
  thumb: string;
  state: 'reading' | 'done' | 'error';
  report?: PhotoReport;
  clean?: CleanCopy | null;
  error?: string;
}

/** Saves a Blob through a temporary link. */
export function save(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Safari reads the file after the click returns, so the URL outlives this tick.
  setTimeout(() => URL.revokeObjectURL(url), 40_000);
}

const GROUPS: Record<FieldGroup, string> = {
  key: 'Keys',
  place: 'Place',
  time: 'Time',
  camera: 'Camera',
  person: 'People',
  software: 'Software',
  other: 'Other',
};
const KEPT: Record<string, string> = { 'Color profile': 'color profile', Orientation: 'rotation' };

function Fields({ fields, struck }: { fields: PhotoField[]; struck: boolean }) {
  const groups = Map.groupBy(fields, (field) => field.group);
  return (
    <div className="fields" data-testid="fields">
      {[...groups].map(([group, rows]) => (
        <div key={group} className="field-set">
          <h4 className="label">{GROUPS[group]}</h4>
          <dl>
            {rows.map((field) => (
              // A label is unique within its group, except keys: two keys never share label and preview.
              <div key={`${field.label}:${field.value}`} className="field" data-group={group}>
                <dt>{field.label}</dt>
                <dd>
                  {field.value}
                  {struck && (
                    <span className="strike" aria-hidden="true">
                      {field.value}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

function Outcome({ report, clean }: { report: PhotoReport; clean: CleanCopy | null | undefined }) {
  const count = report.fields.length;
  const removed = report.removed.filter((block) => block.bytes > 0);
  const kept = report.kept.map((item) => KEPT[item] ?? item.toLowerCase());
  return (
    <div className="photo-foot">
      {clean ? (
        <>
          <p className="photo-done" data-testid="outcome">
            <span className="dot" />
            <span>
              {count
                ? `${count} ${count === 1 ? 'detail' : 'details'} left out of your copy.`
                : removed.length
                  ? 'Extra data left out of your copy.'
                  : 'Nothing to remove.'}{' '}
              Pixels untouched.{kept.length > 0 && ` Kept: ${kept.join(' and ')}.`}
            </span>
          </p>
          <button
            type="button"
            className="btn btn-accent"
            data-testid="download"
            onClick={() => save(clean.name, clean.blob)}
          >
            Download clean copy
          </button>
        </>
      ) : (
        <p className="photo-problem" data-testid="outcome">
          <span className="chip chip-warn">No copy</span>
          <span>{report.problem}</span>
        </p>
      )}
      {removed.length > 0 && (
        <p className="photo-removed">
          <span className="label">{clean ? 'Removed' : 'Inside'}</span>
          <span>{removed.map((block) => `${block.what}, ${bytesLabel(block.bytes)}`).join(' · ')}</span>
        </p>
      )}
    </div>
  );
}

/** One photo: its preview, the headline finding, every field, and the clean copy. Memoized: a batch updates one card at a time. */
export const PhotoCard = memo(function PhotoCard({ card }: { card: Card }) {
  const ref = useRef<HTMLElement>(null);
  const [drawn, setDrawn] = useState(true);
  const { report, clean } = card;
  const format = report ? FORMATS[report.format].name : null;
  const struck = card.state === 'done' && Boolean(clean);
  const where = report?.place ? coordinates(report.place) : '';
  const [lat, lon] = where.split(', ');

  // Where each field sits down the card, so its strike lands as the scan line passes it.
  useLayoutEffect(() => {
    const article = ref.current;
    if (!article || !struck) return;
    const box = article.getBoundingClientRect();
    for (const row of article.querySelectorAll<HTMLElement>('.field')) {
      const at = row.getBoundingClientRect();
      row.style.setProperty('--at', ((at.top + at.height / 2 - box.top) / (box.height || 1)).toFixed(3));
    }
  }, [struck]);

  return (
    <article
      ref={ref}
      className="photo"
      data-testid="photo"
      data-state={card.state}
      data-format={report?.format}
      data-kind={report?.headline.kind}
      aria-busy={card.state === 'reading' || undefined}
      aria-labelledby={`photo-${card.key}`}
    >
      <div className="photo-media">
        {card.state === 'error' ? null : drawn ? (
          <img
            className="photo-thumb"
            src={card.thumb}
            alt=""
            decoding="async"
            onError={() => setDrawn(false)}
          />
        ) : (
          <div className="photo-none" data-testid="no-preview">
            <b>{format ?? 'File'}</b>
            <span>{format ? 'No preview in this browser' : 'No preview'}</span>
          </div>
        )}
        <p className="photo-meta">
          {format && <span className="chip">{format}</span>}
          <span className="photo-name" id={`photo-${card.key}`}>
            {card.name}
          </span>
          <span className="photo-size">{bytesLabel(card.size)}</span>
        </p>
      </div>
      <div className="photo-body">
        {card.state === 'reading' && <p className="photo-reading">Reading…</p>}
        {card.state === 'error' && (
          <p className="photo-problem" data-testid="outcome">
            <span className="chip chip-warn">Not read</span>
            <span>{card.error}</span>
          </p>
        )}
        {report && (
          <>
            <h3 className="photo-head">{report.headline.title}</h3>
            {report.place ? (
              <div className="photo-place">
                {/* Latitude and longitude each stay whole; the line breaks between them when it must. */}
                <p className="photo-where" data-testid="where">
                  <span>{lat},</span> <span>{lon}</span>
                </p>
                <WorldMap
                  lat={report.place.lat}
                  lon={report.place.lon}
                  label={`World map with a dot at ${where}`}
                />
              </div>
            ) : (
              <p className="photo-detail" data-testid="detail">
                {report.headline.detail}
              </p>
            )}
            {report.fields.length > 0 && <Fields fields={report.fields} struck={struck} />}
            <Outcome report={report} clean={clean} />
          </>
        )}
      </div>
      {struck && <span className="scan" aria-hidden="true" />}
    </article>
  );
});
