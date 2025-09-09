import './globals.css'
import { Varela } from 'next/font/google'

const varela = Varela({
  subsets: ['latin'],
  weight: ['400'],
})


export const metadata = {
  title: 'LLM MindMap - Infinite Canvas',
  description: 'An infinite canvas for mind mapping',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0,0&icon_names=drag_indicator" />
      </head>
      <body className={varela.className}>{children}</body>
    </html>
  )
}