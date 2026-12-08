// 一套自绘线性图标：24 网格、统一 1.6 描边、圆头圆角，避免 emoji/unicode 当图标用。
const paths = {
  upload: (
    <>
      <path d="M12 15V4" />
      <path d="m7 9 5-5 5 5" />
      <path d="M4 20h16" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 2.6-6.4" />
      <path d="M3 4v5h5" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  glossary: (
    <>
      <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M5 17a3 3 0 0 1 3-3h11" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.7" />
      <path d="M20 4v5h-5" />
    </>
  ),
  export: (
    <>
      <path d="M12 4v10" />
      <path d="m7 9 5 5 5-5" />
      <path d="M4 20h16" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </>
  ),
  left: <path d="m14 6-6 6 6 6" />,
  right: <path d="m10 6 6 6-6 6" />,
  collapseLeft: (
    <>
      <path d="M9 5v14" />
      <path d="m15 8-4 4 4 4" />
    </>
  ),
  collapseRight: (
    <>
      <path d="M15 5v14" />
      <path d="m9 8 4 4-4 4" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 7.6-1.7" />
    </>
  ),
  arrow: <path d="M5 12h13m-5-5 5 5-5 5" />,
  settings: (
    <>
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h13" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="19" cy="17" r="2" />
    </>
  ),
  home: (
    <>
      <path d="m4 11 8-7 8 7" />
      <path d="M6 10v9h12v-9" />
    </>
  ),
  brush: (
    <>
      <path d="M4 20c3-1 4-2 5-5l8-8a2 2 0 0 1 3 3l-8 8c-3 1-4 2-5 5z" />
      <path d="m14 7 3 3" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9 7V5h6v2" />
      <path d="M6 7l1 13h10l1-13" />
    </>
  ),
  dropper: (
    <>
      <path d="m15 4 5 5-2 2-5-5z" />
      <path d="m13 6-8 8v4h4l8-8" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  pen: (
    <>
      <path d="m4 20 4-1 11-11a2 2 0 0 0-3-3L5 16z" />
      <path d="m14 6 3 3" />
    </>
  ),
  check: <path d="m5 12 5 5 9-10" />,
  undo: (
    <>
      <path d="M9 7 4 12l5 5" />
      <path d="M20 17a7 7 0 0 0-7-7H4" />
    </>
  ),
  redo: (
    <>
      <path d="m15 7 5 5-5 5" />
      <path d="M4 17a7 7 0 0 1 7-7h9" />
    </>
  ),
  filter: (
    <>
      <path d="M4 5h16l-6.4 7.4V18l-3.2 1.6v-7.2L4 5Z" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16" />
      <path d="M12 4c2.2 2.4 3.2 5 3.2 8s-1 5.6-3.2 8c-2.2-2.4-3.2-5-3.2-8s1-5.6 3.2-8Z" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v10" />
      <path d="m7 11 5 5 5-5" />
      <path d="M4 20h16" />
    </>
  ),
  puzzle: (
    <>
      <path d="M10 4a2 2 0 0 1 4 0v2h3a1 1 0 0 1 1 1v3h2a2 2 0 0 1 0 4h-2v3a1 1 0 0 1-1 1h-3v-2a2 2 0 0 0-4 0v2H7a1 1 0 0 1-1-1v-3H4a2 2 0 0 1 0-4h2V7a1 1 0 0 1 1-1h3Z" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </>
  ),
  chevronDown: <path d="m6 9 6 6 6-6" />,
}

export default function Icon({ name, size = 16, className = '', ...rest }) {
  return (
    <svg
      className={'icon' + (className ? ' ' + className : '')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {paths[name]}
    </svg>
  )
}
