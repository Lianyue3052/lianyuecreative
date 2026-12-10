import type { Tag } from '../types/kanban.ts';

interface TagChipProps {
  tag: Tag;
  active?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onRemove?: (e: React.MouseEvent) => void;
}

export function TagChip({
  tag,
  active,
  onClick,
  onRemove,
}: TagChipProps) {
  const cleanName = tag.name.replace(/^#+/, '').toLowerCase();
  const label = `#${cleanName}`;

  const activeClass = active
    ? 'text-[var(--text-primary)] font-medium underline underline-offset-4'
    : 'text-[var(--text-secondary)]';

  const baseClass = `inline-flex items-center gap-1 text-[12px] font-normal leading-tight whitespace-nowrap shrink-0 transition-colors ${activeClass}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClass} cursor-pointer hover:text-[var(--text-primary)]`}
      >
        <span>{label}</span>
      </button>
    );
  }

  return (
    <span className={baseClass}>
      <span>{label}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${cleanName} tag`}
          title={`Remove #${cleanName}`}
          className="ml-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer leading-none px-0.5"
        >
          ×
        </button>
      )}
    </span>
  );
}
