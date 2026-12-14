import React from 'react';

export interface RunNotesStripProps {
  notes: string[];
  title?: string;
  className?: string;
}

function isCacheNote(note: string): boolean {
  const upper = note.toUpperCase();
  return (
    upper.includes('CACHE') ||
    upper.includes('SERVED FROM CACHE') ||
    upper.includes('FALLBACK')
  );
}

export function RunNotesStrip({
  notes,
  title = 'Run Notes & Audit Trail',
  className = '',
}: RunNotesStripProps) {
  return (
    <section
      aria-label={title}
      className={['relative pt-[14px]', className].join(' ')}
    >
      {/* Taped top edge */}
      <div
        aria-hidden="true"
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[132px] h-[24px] bg-tape border-2 border-ink -rotate-[1.5deg] z-sticky"
      />

      <div className="bg-kraft text-ink border-3 border-ink torn-bottom px-24 pt-32 pb-48">
        <div className="flex items-center justify-between gap-12 mb-16">
          <h2 className="text-h3 font-bold text-ink">{title}</h2>
          <span className="font-mono text-[12px] uppercase tracking-[0.08em] px-8 py-4 border-2 border-ink bg-card text-ink">
            {notes.length} entries
          </span>
        </div>

        {notes.length === 0 ? (
          <p className="font-mono text-small text-ink">
            No run notes recorded for this run.
          </p>
        ) : (
          <ul className="flex flex-col gap-12">
            {notes.map((note, idx) => {
              const cacheFlag = isCacheNote(note);
              return (
                <li
                  key={`${idx}-${note.slice(0, 24)}`}
                  className="flex flex-wrap items-start gap-8 pt-12 border-t-2 border-dashed border-ink first:border-t-0 first:pt-0 font-mono text-[13px] leading-[20px]"
                >
                  {cacheFlag ? (
                    <span className="inline-flex items-center px-8 py-[2px] border-2 border-ink bg-orange text-[#111111] font-mono text-[11px] font-bold uppercase tracking-[0.08em] shrink-0">
                      CACHE
                    </span>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="font-bold select-none shrink-0"
                    >
                      •
                    </span>
                  )}
                  <span className="flex-1 min-w-[200px] break-words">
                    {note}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
