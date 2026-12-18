import type { ReactNode } from 'react'

// Explicit, unticked-by-default consent for forms that collect personal data
// (DPDP Act 2023: consent must be free, specific, informed and unambiguous).
export default function ConsentCheckbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
}) {
  return (
    <label className="flex items-start gap-2.5 text-xs text-slate-600 leading-relaxed cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        required
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
      />
      <span>{label}</span>
    </label>
  )
}
