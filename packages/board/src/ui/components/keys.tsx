import { useUi } from '../i18n/context.ts';

const KEYS: [string, string][] = [
  ['/', 'ky.search'],
  ['j / k', 'Luồng sau / trước'],
  ['Enter', 'Mở chi tiết'],
  ['c', 'ky.copy'],
  ['a', 'ky.agents'],
  ['Esc', 'Đóng'],
  ['?', 'Bảng này'],
];

/** The keys of the page, shown by `?` and the header button; Esc closes it. */
export const Keys = (props: { open: boolean }) => {
  const { t } = useUi();

  return (
    <div className="keys" id="keys" hidden={!props.open} role="region" aria-label={t('Phím tắt')}>
      <h2>{t('Phím tắt')}</h2>
      <dl>
        {KEYS.map(([key, text]) => {
          return (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{t(text)}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
};
