import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { ArrowLeft, Copy, Plus, Upload, X } from 'lucide-react';
import type {
  BibleImageLabel,
  BibleReferenceImage,
  CharacterItemData,
  PropCategory,
  PropItemData,
  PropStatus,
  WorkspaceItem,
} from '../types/workspace.ts';
import {
  BIBLE_IMAGE_LABELS,
  createBibleReferenceImage,
} from '../utils/bibleHelpers.ts';
import {
  getPropAppearsInShots,
  normalizePropData,
  PROP_CATEGORIES,
  PROP_STATUSES,
} from '../utils/breakdownHelpers.ts';
import { saveImage } from '../utils/imageStore.ts';
import { normalizeShotData } from '../utils/shotsHelpers.ts';
import { formatRelativeTime, normalizeTagName } from '../utils/taskHelpers.ts';
import {
  getIncomingBacklinks,
  getOutgoingLinks,
  isItemArchived,
} from '../utils/workspaceData.ts';
import { BlobAwareImage } from './BlobAwareImage.tsx';

interface PropDetailPanelProps {
  propItem: WorkspaceItem<PropItemData>;
  allItems: WorkspaceItem[];
  characters: WorkspaceItem<CharacterItemData>[];
  allWorkspaceTags: string[];
  onBack: () => void;
  onUpsertItem: (
    item: WorkspaceItem,
    options?: { skipUndo?: boolean; immediate?: boolean }
  ) => void;
  onDuplicateItem: (item: WorkspaceItem) => WorkspaceItem;
  onArchiveItem: (itemId: string) => void;
  onDeleteForeverItem: (itemId: string) => void;
  onOpenShot: (shotId: string) => void;
  onOpenLinkedItem: (item: WorkspaceItem) => void;
  onNotify?: (title: string, summary: string) => void;
}

export function PropDetailPanel({
  propItem,
  allItems,
  characters,
  allWorkspaceTags,
  onBack,
  onUpsertItem,
  onDuplicateItem,
  onArchiveItem,
  onDeleteForeverItem,
  onOpenShot,
  onOpenLinkedItem,
  onNotify,
}: PropDetailPanelProps) {
  const propData = useMemo(
    () => normalizePropData(propItem.data),
    [propItem.data]
  );

  const [titleDraft, setTitleDraft] = useState(propItem.title);
  const [descDraft, setDescDraft] = useState(propData.description);
  const [identityDraft, setIdentityDraft] = useState(propData.identityBlock);
  const [notesDraft, setNotesDraft] = useState(propData.notes);
  const [tagInput, setTagInput] = useState('');
  const [linkQuery, setLinkQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestItemRef = useRef(propItem);
  latestItemRef.current = propItem;

  useEffect(() => {
    setTitleDraft(propItem.title);
    setDescDraft(propData.description);
    setIdentityDraft(propData.identityBlock);
    setNotesDraft(propData.notes);
    setConfirmDelete(false);
  }, [propItem.id, propItem.title, propData.description, propData.identityBlock, propData.notes]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  const scheduleTextSave = (
    nextTitle: string,
    nextDesc: string,
    nextIdentity: string,
    nextNotes: string
  ) => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      const cur = latestItemRef.current;
      const curData = normalizePropData(cur.data);
      onUpsertItem({
        ...cur,
        title: nextTitle.trim() || 'Untitled prop',
        updatedAt: Date.now(),
        data: {
          ...curData,
          description: nextDesc,
          identityBlock: nextIdentity,
          notes: nextNotes,
        },
      });
    }, 1500);
  };

  const commitTextNow = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const cleanTitle = titleDraft.trim() || 'Untitled prop';
    if (
      cleanTitle !== propItem.title ||
      descDraft !== propData.description ||
      identityDraft !== propData.identityBlock ||
      notesDraft !== propData.notes
    ) {
      onUpsertItem({
        ...propItem,
        title: cleanTitle,
        updatedAt: Date.now(),
        data: {
          ...propData,
          description: descDraft,
          identityBlock: identityDraft,
          notes: notesDraft,
        },
      });
    }
  };

  const updateDataImmediate = (patch: Partial<PropItemData>, extraLinks?: string[]) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const nextData = normalizePropData({
      ...propData,
      description: descDraft,
      identityBlock: identityDraft,
      notes: notesDraft,
      ...patch,
    });
    onUpsertItem(
      {
        ...propItem,
        title: titleDraft.trim() || 'Untitled prop',
        links: extraLinks ?? propItem.links,
        updatedAt: Date.now(),
        data: nextData,
      },
      { immediate: true }
    );
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const imageFiles = Array.from(fileList).filter((f) =>
      f.type.startsWith('image/')
    );
    if (imageFiles.length === 0) return;
    setUploading(true);
    try {
      const added: BibleReferenceImage[] = [];
      for (const file of imageFiles) {
        const saved = await saveImage({
          file,
          ownerItemId: propItem.id,
          variant: 'high',
        });
        added.push(createBibleReferenceImage(saved.ref, 'other'));
      }
      if (added.length > 0) {
        updateDataImmediate({
          images: [...propData.images, ...added],
        });
      }
    } catch (err) {
      onNotify?.(
        'Upload failed',
        err instanceof Error ? err.message : 'Could not save reference image.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingOver(false);
    if (e.dataTransfer.files?.length) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const files: File[] = [];
    for (const it of items) {
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void handleUploadFiles(files);
    }
  };

  const appearsInShots = useMemo(
    () => getPropAppearsInShots(propItem.id, allItems),
    [propItem.id, allItems]
  );

  const outgoingLinks = useMemo(
    () => getOutgoingLinks(propItem, allItems),
    [propItem, allItems]
  );

  const backlinks = useMemo(
    () => getIncomingBacklinks(propItem.id, allItems),
    [propItem.id, allItems]
  );

  const linkCandidates = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    const existing = new Set([propItem.id, ...propItem.links]);
    return allItems
      .filter(
        (it) =>
          !isItemArchived(it) &&
          !existing.has(it.id) &&
          (q === '' || it.title.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [allItems, linkQuery, propItem.id, propItem.links]);

  const addTag = (raw: string) => {
    const norm = normalizeTagName(raw);
    if (!norm || propItem.tags.includes(norm) || propItem.tags.length >= 8) {
      setTagInput('');
      return;
    }
    onUpsertItem(
      {
        ...propItem,
        tags: [...propItem.tags, norm],
        updatedAt: Date.now(),
      },
      { immediate: true }
    );
    setTagInput('');
  };

  const removeTag = (tag: string) => {
    onUpsertItem(
      {
        ...propItem,
        tags: propItem.tags.filter((t) => t !== tag),
        updatedAt: Date.now(),
      },
      { immediate: true }
    );
  };

  return (
    <div
      onPaste={handlePaste}
      className="space-y-6 pb-8 max-w-4xl min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => {
            commitTextNow();
            onBack();
          }}
          className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Back to props</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-[11px] text-[var(--text-muted)]">
            Updated {formatRelativeTime(propItem.updatedAt)}
          </span>
          <button
            type="button"
            onClick={() => {
              commitTextNow();
              onDuplicateItem(propItem);
            }}
            className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
          >
            <Copy className="w-3 h-3" strokeWidth={1.5} />
            <span>Duplicate</span>
          </button>
          <button
            type="button"
            onClick={() => onArchiveItem(propItem.id)}
            className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Archive
          </button>
          {confirmDelete ? (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onDeleteForeverItem(propItem.id)}
                className="px-2.5 py-1 rounded-[6px] border border-[var(--border-strong)] text-[var(--accent)] font-medium cursor-pointer"
              >
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="text-[11px] text-[var(--text-muted)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] cursor-pointer"
            >
              Delete
            </button>
          )}
        </div>
      </div>

      {/* Main metadata */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2 space-y-1">
          <label className="block text-[11px] font-medium text-[var(--text-muted)]">
            Prop name
          </label>
          <input
            value={titleDraft}
            onChange={(e) => {
              const v = e.target.value;
              setTitleDraft(v);
              scheduleTextSave(v, descDraft, identityDraft, notesDraft);
            }}
            onBlur={commitTextNow}
            className="w-full px-3 py-2 text-[16px] font-medium rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[var(--text-primary)]"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-[var(--text-muted)]">
            Category
          </label>
          <select
            value={propData.category}
            onChange={(e) =>
              updateDataImmediate({ category: e.target.value as PropCategory })
            }
            className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          >
            {PROP_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat.charAt(0).toUpperCase() + cat.slice(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-[var(--text-muted)]">
            Status
          </label>
          <select
            value={propData.status}
            onChange={(e) =>
              updateDataImmediate({ status: e.target.value as PropStatus })
            }
            className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          >
            {PROP_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2 space-y-1">
          <label className="block text-[11px] font-medium text-[var(--text-muted)]">
            Owner character
          </label>
          <select
            value={propData.ownerCharacterId}
            onChange={(e) => {
              const nextOwnerId = e.target.value;
              const prevOwnerId = propData.ownerCharacterId;
              const nextLinks = propItem.links.filter((id) => id !== prevOwnerId);
              if (nextOwnerId && !nextLinks.includes(nextOwnerId)) {
                nextLinks.push(nextOwnerId);
              }
              updateDataImmediate({ ownerCharacterId: nextOwnerId }, nextLinks);
            }}
            className="w-full px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] text-[var(--text-primary)]"
          >
            <option value="">Unassigned / shared</option>
            {characters.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-[11px] font-medium text-[var(--text-muted)]">
          Description
        </label>
        <textarea
          rows={3}
          value={descDraft}
          onChange={(e) => {
            const v = e.target.value;
            setDescDraft(v);
            scheduleTextSave(titleDraft, v, identityDraft, notesDraft);
          }}
          onBlur={commitTextNow}
          placeholder="Material, dimensions, wear and tear, story significance..."
          className="w-full px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[var(--text-primary)] resize-y"
        />
      </div>

      <div className="space-y-1">
        <label className="block text-[11px] font-medium text-[var(--text-muted)]">
          Identity block (used in shot prompt builder & continuity)
        </label>
        <textarea
          rows={3}
          value={identityDraft}
          onChange={(e) => {
            const v = e.target.value;
            setIdentityDraft(v);
            scheduleTextSave(titleDraft, descDraft, v, notesDraft);
          }}
          onBlur={commitTextNow}
          placeholder="Exact visual details that must remain consistent across generated shots..."
          className="w-full px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[var(--text-primary)] resize-y"
        />
      </div>

      {/* Reference Images */}
      <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-[var(--text-primary)]">
            Reference images ({propData.images.length})
          </span>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleUploadFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 rounded-[6px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>{uploading ? 'Uploading...' : 'Add image'}</span>
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingOver(true);
          }}
          onDragLeave={() => setDraggingOver(false)}
          onDrop={handleDrop}
          className={`p-3 rounded-[8px] border border-dashed ${
            draggingOver
              ? 'border-[var(--accent)] bg-[var(--bg-subtle)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35'
          }`}
        >
          {propData.images.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)] text-center py-4">
              Drop, paste, or upload reference images (resized via shared image helper)
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {propData.images.map((img) => (
                <div
                  key={img.id}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2 space-y-2"
                >
                  <div className="aspect-[4/3] w-full overflow-hidden rounded-[4px] bg-[var(--bg-subtle)]">
                    <BlobAwareImage
                      value={img.fileId}
                      alt={propItem.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={img.label}
                      onChange={(e) => {
                        const nextLabel = e.target.value as BibleImageLabel;
                        updateDataImmediate({
                          images: propData.images.map((im) =>
                            im.id === img.id ? { ...im, label: nextLabel } : im
                          ),
                        });
                      }}
                      className="flex-1 min-w-0 px-1.5 py-1 text-[11px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                    >
                      {BIBLE_IMAGE_LABELS.map((lbl) => (
                        <option key={lbl} value={lbl}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        updateDataImmediate({
                          images: propData.images.filter((im) => im.id !== img.id),
                        })
                      }
                      aria-label="Remove image"
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Notes */}
      <div className="space-y-1">
        <label className="block text-[11px] font-medium text-[var(--text-muted)]">
          Production notes
        </label>
        <textarea
          rows={3}
          value={notesDraft}
          onChange={(e) => {
            const v = e.target.value;
            setNotesDraft(v);
            scheduleTextSave(titleDraft, descDraft, identityDraft, v);
          }}
          onBlur={commitTextNow}
          placeholder="Handling cues, continuity states, rigging or lighting notes..."
          className="w-full px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-card)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[var(--text-primary)] resize-y"
        />
      </div>

      {/* Appears in shots */}
      <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
        <h3 className="text-[12px] font-medium text-[var(--text-primary)]">
          Appears in shots ({appearsInShots.length})
        </h3>
        {appearsInShots.length === 0 ? (
          <p className="text-[12px] text-[var(--text-muted)]">
            Not linked to any shots yet.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {appearsInShots.map((sh) => {
              const sd = normalizeShotData(sh.data);
              return (
                <button
                  key={sh.id}
                  type="button"
                  onClick={() => onOpenShot(sh.id)}
                  className="px-2.5 py-1 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-primary)] cursor-pointer"
                >
                  {sd.number || 'Shot'} — {sd.purpose || sh.title}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Tags */}
      <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
        <span className="block text-[12px] font-medium text-[var(--text-primary)]">
          Tags
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {propItem.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
            >
              <span>#{tag}</span>
              <button
                type="button"
                onClick={() => removeTag(tag)}
                aria-label={`Remove tag ${tag}`}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3 h-3" strokeWidth={1.5} />
              </button>
            </span>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addTag(tagInput);
            }}
            className="inline-flex items-center gap-1"
          >
            <input
              list="prop-tag-suggestions"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="Add tag..."
              className="px-2 py-1 text-[12px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] w-32"
            />
            <datalist id="prop-tag-suggestions">
              {allWorkspaceTags.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <button
              type="submit"
              disabled={!tagInput.trim()}
              className="p-1 rounded-[4px] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </form>
        </div>
      </div>

      {/* Links & Backlinks */}
      <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
        <h3 className="text-[12px] font-medium text-[var(--text-primary)]">
          Links & Backlinks
        </h3>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {outgoingLinks.map((lnk) => (
              <span
                key={lnk.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-primary)]"
              >
                <button
                  type="button"
                  onClick={() => onOpenLinkedItem(lnk)}
                  className="hover:underline cursor-pointer"
                >
                  {lnk.title}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpsertItem(
                      {
                        ...propItem,
                        links: propItem.links.filter((id) => id !== lnk.id),
                        updatedAt: Date.now(),
                      },
                      { immediate: true }
                    )
                  }
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3 h-3" strokeWidth={1.5} />
                </button>
              </span>
            ))}
          </div>
          <div className="relative max-w-sm">
            <input
              value={linkQuery}
              onChange={(e) => setLinkQuery(e.target.value)}
              placeholder="Link another item..."
              className="w-full px-2.5 py-1.5 text-[12px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]"
            />
            {linkQuery.trim() && linkCandidates.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-[var(--shadow-overlay)] z-20 max-h-48 overflow-y-auto py-1">
                {linkCandidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => {
                      onUpsertItem(
                        {
                          ...propItem,
                          links: Array.from(new Set([...propItem.links, cand.id])),
                          updatedAt: Date.now(),
                        },
                        { immediate: true }
                      );
                      setLinkQuery('');
                    }}
                    className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {cand.title}{' '}
                    <span className="text-[var(--text-muted)]">({cand.type})</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {backlinks.length > 0 && (
          <div className="space-y-1">
            <span className="text-[11px] text-[var(--text-muted)]">
              Referenced by ({backlinks.length})
            </span>
            <div className="flex flex-wrap gap-2">
              {backlinks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onOpenLinkedItem(b)}
                  className="px-2 py-0.5 rounded-[4px] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {b.title}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
