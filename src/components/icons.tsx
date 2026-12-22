import type { ReactNode } from 'react'

const icon = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)

export const HomeIcon = icon(<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />)
export const PhotosIcon = icon(
  <>
    <rect x="4" y="3" width="16" height="18" rx="1.5" />
    <path d="M4 16h16M7.5 12.5l3-3.5 2.5 2.5 1.5-1.5 2 2.5" />
  </>,
)
export const NotesIcon = icon(<path d="M5 4h14v11l-5 5H5zM14 20v-5h5M8.5 9h7M8.5 12.5h4" />)
export const SongIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M12 6.2A5.8 5.8 0 0 1 17.8 12" />
  </>,
)
export const GamesIcon = icon(
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.6" />
    <circle cx="15.5" cy="9.5" r="1.6" fill="currentColor" />
    <circle cx="8.5" cy="14.8" r="1.6" fill="currentColor" />
    <circle cx="15.5" cy="14.8" r="1.6" />
  </>,
)
export const JournalIcon = icon(<path d="M12 6.5C10 5 7 4.5 3.5 5v13.5c3.5-.5 6.5 0 8.5 1.500 2-1.500 5-2 8.500-1.500V5C17 4.500 14 5 12 6.500zM12 6.500V20" />)
export const DatesIcon = icon(<path d="M12 20S4 15.200 4 9.500A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 20 9.500C20 15.200 12 20 12 20z" />)
