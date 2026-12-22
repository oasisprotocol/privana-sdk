'use client'

import { ThemeEditor } from '@/components/theme-editor'
import { HooksPreview } from '@/components/hooks-preview'
import { PreviewLayout } from '@/components/preview-layout'

export default function HooksPage() {
  return (
    <div className="flex h-screen">
      <aside className="m-3 mr-0 w-[320px] shrink-0 overflow-hidden rounded-[20px] border border-neutral-300/80 shadow-[0_1px_3px_rgb(0_0_0/0.08),0_12px_40px_rgb(0_0_0/0.14)] dark:border-neutral-700 dark:shadow-[0_12px_40px_rgb(0_0_0/0.7)]">
        <ThemeEditor />
      </aside>
      <main className="flex-1 overflow-hidden">
        <PreviewLayout>
          <HooksPreview />
        </PreviewLayout>
      </main>
    </div>
  )
}
