import { Dialog } from '@base-ui/react/dialog';
import { useRef } from 'react';
import { Info } from 'lucide-react';
import { useIntl } from 'react-intl';
import { useT } from '../../i18n/index.ts';
import type { MarkPreviewModel } from './types.ts';
import styles from './Feed.module.css';
import controls from './Controls.module.css';

export function MarkPreview({
  open,
  preview,
  zone = 'Europe/Berlin',
  onConfirm,
  onCancel,
  busy = false,
}: {
  open: boolean;
  preview: MarkPreviewModel;
  zone?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const t = useT(),
    intl = useIntl(),
    titleRef = useRef<HTMLHeadingElement>(null),
    bodyRef = useRef<HTMLDivElement>(null);
  const rules = preview.rules ?? [];
  const pending =
    busy || preview.state === 'loading' || preview.state === 'error';
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!value) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.dialog} initialFocus={titleRef}>
          <div className={styles.dialogHeading}>
            <Dialog.Title ref={titleRef} tabIndex={-1}>
              {t('markPreview.title', { count: preview.count })}
            </Dialog.Title>
          </div>
          <div className={styles.previewBody} ref={bodyRef} key={preview.state}>
            <Dialog.Description className={styles.previewAccount}>
              {t('markPreview.account', { account: preview.account })}
            </Dialog.Description>
            {preview.state === 'changed' && (
              <p role="status" className={styles.unchecked}>
                {t('markPreview.changed')}
              </p>
            )}
            {preview.state === 'loading' && (
              <p role="status">{t('bulk.preparing')}</p>
            )}
            {preview.state === 'error' && (
              <p role="alert">{t('markPreview.error')}</p>
            )}
            <p className={styles.previewCriteria}>
              {t('markPreview.criteria', {
                criteria: preview.criteria,
                level: preview.level,
              })}
            </p>
            <p className={styles.meta}>
              {t('markPreview.sources', {
                sources: intl.formatList(
                  preview.sources.map((source) =>
                    t('markPreview.sourceCount', source),
                  ),
                ),
              })}
            </p>
            <details className={styles.sample}>
              <summary
                onClick={(event) => {
                  // Keep the actions in place as the sample expands. A new
                  // preview gets a fresh scroll area and a closed sample.
                  const body = bodyRef.current;
                  if (body)
                    body.style.height = event.currentTarget.closest('details')
                      ?.open
                      ? ''
                      : `${body.getBoundingClientRect().height}px`;
                }}
              >
                {t('bulk.sample', { count: preview.sample.length })}
              </summary>
              <ol>
                {preview.sample.map((post) => (
                  <li key={post.id}>
                    <time dateTime={post.createdAt}>
                      {intl.formatDate(post.createdAt, {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        timeZone: zone,
                      })}
                    </time>
                    <p dir="auto">{post.text}</p>
                  </li>
                ))}
              </ol>
            </details>
            {preview.laterExcluded === false && (
              <p>
                {t('markPreview.unclearIncluded', { count: preview.unclear })}
              </p>
            )}
            <h3 className={styles.exclusionTitle}>
              {t('markPreview.excluded')}
            </h3>
            {rules.length > 0 && (
              <ul className={styles.ruleSummary}>
                {rules.map((rule, index) => (
                  <li key={index}>{rule}</li>
                ))}
              </ul>
            )}
            <dl className={styles.exclusions}>
              <dt>{t('markPreview.held', { rules: rules.length })}</dt>
              <dd>{intl.formatNumber(preview.held)}</dd>
              <dt>{t('markPreview.kept')}</dt>
              <dd>{intl.formatNumber(preview.kept)}</dd>
              {preview.laterExcluded !== false && (
                <>
                  <dt>{t('reviewFeed.tab.unclear')}</dt>
                  <dd>{intl.formatNumber(preview.unclear)}</dd>
                </>
              )}
            </dl>
          </div>
          <p className={styles.platformNotice} data-preview-notice>
            <Info size={20} aria-hidden="true" />
            <span>
              {t(
                preview.platform === 'instagram'
                  ? 'markPreview.nextInstagram'
                  : 'markPreview.nextX',
              )}
            </span>
          </p>
          <div className={styles.dialogActions} data-preview-actions>
            <button
              disabled={pending || !preview.count}
              className={controls.danger}
              onClick={onConfirm}
            >
              {t('markPreview.confirm', { count: preview.count })}
            </button>
            <button className={controls.button} onClick={onCancel}>
              {t('bulk.cancel')}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
