import type { Column, Task } from '../types/kanban.ts';
import type {
  PipelineTemplateItemData,
  PipelineTemplateStage,
  ProductionItemData,
  ProductionStage,
  ProductionStageLink,
  ProductionStageStatus,
  ProductionStageStep,
  ShotItemData,
  TakeItemData,
  WorkspaceItem,
} from '../types/workspace.ts';
import { formatRuntimeSeconds } from './shotsHelpers.ts';
import { getTodayIso } from './taskHelpers.ts';

export const PRODUCTION_KIND_SUGGESTIONS: string[] = [
  'Drama episode',
  'Music video',
  'Ad',
  'Explainer',
];

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function isPipelineTemplateItem(
  item: WorkspaceItem
): item is WorkspaceItem<PipelineTemplateItemData> {
  return item.type === 'template';
}

export function isProductionItem(
  item: WorkspaceItem
): item is WorkspaceItem<ProductionItemData> {
  return item.type === 'production';
}

export function normalizeStageLinks(rawLinks: unknown): ProductionStageLink[] {
  if (!Array.isArray(rawLinks)) return [];
  const result: ProductionStageLink[] = [];
  rawLinks.forEach((entry, idx) => {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed) return;
      if (/^https?:\/\//i.test(trimmed)) {
        result.push({
          id: `stlink-${idx}-${trimmed.slice(-6)}`,
          kind: 'url',
          title: trimmed,
          url: trimmed,
        });
      } else {
        result.push({
          id: `stlink-${idx}-${trimmed}`,
          kind: 'item',
          targetId: trimmed,
          title: trimmed,
        });
      }
      return;
    }
    if (entry && typeof entry === 'object') {
      const obj = entry as Partial<ProductionStageLink>;
      const kind = obj.kind === 'url' ? 'url' : 'item';
      const url = typeof obj.url === 'string' ? obj.url.trim() : '';
      const targetId =
        typeof obj.targetId === 'string' ? obj.targetId.trim() : '';
      if (kind === 'url' && !url) return;
      if (kind === 'item' && !targetId) return;
      result.push({
        id:
          typeof obj.id === 'string' && obj.id.trim()
            ? obj.id
            : makeUid('stlink'),
        kind,
        ...(kind === 'item' ? { targetId } : {}),
        ...(kind === 'url' ? { url } : {}),
        title:
          typeof obj.title === 'string' && obj.title.trim()
            ? obj.title.trim()
            : kind === 'url'
            ? url
            : targetId,
      });
    }
  });
  return result;
}

export function normalizeProductionData(
  raw: Partial<ProductionItemData> | undefined
): ProductionItemData {
  const stages: ProductionStage[] = Array.isArray(raw?.stages)
    ? raw.stages.map((st, sIdx) => {
        const status: ProductionStageStatus =
          st.status === 'done' || st.status === 'in_progress'
            ? st.status
            : 'not_started';
        const steps: ProductionStageStep[] = Array.isArray(st.steps)
          ? st.steps.map((step, stepIdx) => ({
              id:
                typeof step.id === 'string' && step.id.trim()
                  ? step.id
                  : `step-${sIdx}-${stepIdx}-${makeUid('s')}`,
              title: typeof step.title === 'string' ? step.title : '',
              completed: Boolean(step.completed),
              ...(typeof step.cardId === 'string' && step.cardId.trim()
                ? { cardId: step.cardId }
                : {}),
            }))
          : [];
        return {
          id:
            typeof st.id === 'string' && st.id.trim()
              ? st.id
              : `stage-${sIdx}-${makeUid('st')}`,
          title: typeof st.title === 'string' ? st.title : `Stage ${sIdx + 1}`,
          status,
          steps,
          notes: typeof st.notes === 'string' ? st.notes : '',
          links: normalizeStageLinks(st.links),
          isGate: Boolean(st.isGate),
          approvedDate:
            typeof st.approvedDate === 'string' ? st.approvedDate : '',
          approvedNote:
            typeof st.approvedNote === 'string' ? st.approvedNote : '',
          ...(typeof st.gateBypassNote === 'string' && st.gateBypassNote.trim()
            ? { gateBypassNote: st.gateBypassNote }
            : {}),
        };
      })
    : [];

  return {
    kind: typeof raw?.kind === 'string' ? raw.kind : '',
    targetRuntime:
      typeof raw?.targetRuntime === 'string' ? raw.targetRuntime : '',
    dueDate: typeof raw?.dueDate === 'string' ? raw.dueDate : '',
    creditsBudget:
      typeof raw?.creditsBudget === 'number' &&
      Number.isFinite(raw.creditsBudget) &&
      raw.creditsBudget > 0
        ? raw.creditsBudget
        : null,
    creditsUsed:
      typeof raw?.creditsUsed === 'number' &&
      Number.isFinite(raw.creditsUsed) &&
      raw.creditsUsed >= 0
        ? raw.creditsUsed
        : 0,
    creditsUnit:
      typeof raw?.creditsUnit === 'string' && raw.creditsUnit.trim()
        ? raw.creditsUnit.trim()
        : 'credits',
    ...(typeof raw?.templateId === 'string' && raw.templateId.trim()
      ? { templateId: raw.templateId }
      : {}),
    ...(typeof raw?.lookId === 'string' && raw.lookId.trim()
      ? { lookId: raw.lookId.trim() }
      : {}),
    finalPublishedLink:
      typeof raw?.finalPublishedLink === 'string' ? raw.finalPublishedLink : '',
    finalFileLocation:
      typeof raw?.finalFileLocation === 'string' ? raw.finalFileLocation : '',
    stages,
  };
}

export function normalizeTemplateData(
  raw: Partial<PipelineTemplateItemData> | undefined
): PipelineTemplateItemData {
  const stages: PipelineTemplateStage[] = Array.isArray(raw?.stages)
    ? raw.stages.map((st, idx) => ({
        id:
          typeof st.id === 'string' && st.id.trim()
            ? st.id
            : `tplstage-${idx}-${makeUid('ts')}`,
        title: typeof st.title === 'string' ? st.title : `Stage ${idx + 1}`,
        isGate: Boolean(st.isGate),
        steps: Array.isArray(st.steps)
          ? st.steps.map((s) => String(s).trim()).filter(Boolean)
          : [],
      }))
    : [];

  return {
    kind: typeof raw?.kind === 'string' ? raw.kind : '',
    stages,
  };
}

export function cloneStagesFromTemplate(
  templateStages: PipelineTemplateStage[]
): ProductionStage[] {
  return templateStages.map((st, idx) => ({
    id: makeUid(`stage-${idx + 1}`),
    title: st.title,
    status: 'not_started',
    steps: st.steps.map((stepTitle, sIdx) => ({
      id: makeUid(`step-${idx + 1}-${sIdx + 1}`),
      title: stepTitle,
      completed: false,
    })),
    notes: '',
    links: [],
    isGate: Boolean(st.isGate),
    approvedDate: '',
    approvedNote: '',
  }));
}

export function createProductionFromTemplate(options: {
  title: string;
  template?: WorkspaceItem<PipelineTemplateItemData> | null;
  kind?: string;
  targetRuntime?: string;
  dueDate?: string;
  creditsBudget?: number | null;
  creditsUnit?: string;
}): WorkspaceItem<ProductionItemData> {
  const now = Date.now();
  const tplData = options.template
    ? normalizeTemplateData(options.template.data)
    : null;
  const resolvedKind =
    options.kind?.trim() || tplData?.kind?.trim() || 'Drama episode';
  const stages = tplData ? cloneStagesFromTemplate(tplData.stages) : [];

  return {
    id: makeUid('prod'),
    type: 'production',
    title: options.title.trim() || 'Untitled production',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: resolvedKind,
      targetRuntime: options.targetRuntime?.trim() ?? '',
      dueDate: options.dueDate?.trim() ?? '',
      creditsBudget:
        typeof options.creditsBudget === 'number' &&
        Number.isFinite(options.creditsBudget) &&
        options.creditsBudget > 0
          ? options.creditsBudget
          : null,
      creditsUsed: 0,
      creditsUnit: options.creditsUnit?.trim() || 'credits',
      ...(options.template ? { templateId: options.template.id } : {}),
      finalPublishedLink: '',
      finalFileLocation: '',
      stages,
    },
  };
}

export function createBlankPipelineTemplateItem(
  title = 'Untitled template',
  kind = ''
): WorkspaceItem<PipelineTemplateItemData> {
  const now = Date.now();
  return {
    id: makeUid('ptpl'),
    type: 'template',
    title: title.trim() || 'Untitled template',
    body: '',
    tags: [],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: kind.trim(),
      stages: [
        {
          id: makeUid('ts'),
          title: 'Concept',
          isGate: false,
          steps: ['Define goal', 'Collect references', 'Outline beat sheet'],
        },
        {
          id: makeUid('ts'),
          title: 'Approval',
          isGate: true,
          steps: [
            'Check continuity',
            'Verify tone and framing',
            'Confirm export specs',
          ],
        },
      ],
    },
  };
}

export function createTemplateFromProduction(
  production: WorkspaceItem<ProductionItemData>,
  customTitle?: string
): WorkspaceItem<PipelineTemplateItemData> {
  const now = Date.now();
  const data = normalizeProductionData(production.data);
  const stages: PipelineTemplateStage[] = data.stages.map((st) => ({
    id: makeUid('ts'),
    title: st.title,
    isGate: Boolean(st.isGate),
    steps: st.steps.map((step) => step.title).filter(Boolean),
  }));

  return {
    id: makeUid('ptpl'),
    type: 'template',
    title:
      customTitle?.trim() ||
      `${production.title.trim() || 'Production'} template`,
    body: '',
    tags: [...production.tags],
    links: [],
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    data: {
      kind: data.kind,
      stages,
    },
  };
}

export interface ProductionProgressSummary {
  totalStages: number;
  doneStages: number;
  currentStageIndex: number; // -1 if complete or empty
  currentStage: ProductionStage | null;
  isComplete: boolean;
  stageNumber: number; // 1-based current stage or totalStages if complete
  currentStageTitle: string;
  stageCountLabel: string; // e.g. "Stage 3 of 11"
  progressRatio: number; // 0..1
}

export function getProductionProgress(
  stages: ProductionStage[]
): ProductionProgressSummary {
  const totalStages = stages.length;
  const doneStages = stages.filter((s) => s.status === 'done').length;
  const currentStageIndex = stages.findIndex((s) => s.status !== 'done');
  const isComplete = totalStages > 0 && currentStageIndex === -1;
  const currentStage =
    currentStageIndex >= 0 ? stages[currentStageIndex] : null;
  const stageNumber =
    totalStages === 0
      ? 0
      : isComplete
      ? totalStages
      : currentStageIndex + 1;
  const currentStageTitle =
    totalStages === 0
      ? 'No stages'
      : isComplete
      ? 'Complete'
      : currentStage?.title || `Stage ${stageNumber}`;
  const stageCountLabel =
    totalStages === 0
      ? 'No stages'
      : `Stage ${stageNumber} of ${totalStages}`;
  const progressRatio = totalStages === 0 ? 0 : doneStages / totalStages;

  return {
    totalStages,
    doneStages,
    currentStageIndex,
    currentStage,
    isComplete,
    stageNumber,
    currentStageTitle,
    stageCountLabel,
    progressRatio,
  };
}

export function getStageStepProgress(stage: ProductionStage): {
  completed: number;
  total: number;
  label: string;
} {
  const total = stage.steps.length;
  const completed = stage.steps.filter((s) => s.completed).length;
  return {
    completed,
    total,
    label: `${completed} of ${total}`,
  };
}

export function getUnapprovedPriorGates(
  stages: ProductionStage[],
  stageIndex: number
): ProductionStage[] {
  if (stageIndex <= 0) return [];
  return stages
    .slice(0, stageIndex)
    .filter((st) => st.isGate && !st.approvedDate.trim());
}

export interface ProductionStatsSummary {
  credits: {
    used: number;
    budget: number;
    unit: string;
    label: string;
  } | null;
  shots: {
    approved: number;
    total: number;
    label: string;
  } | null;
  runtime: {
    current: string;
    target: string;
    label: string;
  } | null;
}

export function hasShotsRoomData(allItems: WorkspaceItem[]): boolean {
  return allItems.some(
    (item) => item.archivedAt === null && item.type === 'shot'
  );
}

export function computeProductionStats(
  production: WorkspaceItem<ProductionItemData>,
  allItems: WorkspaceItem[]
): ProductionStatsSummary {
  const data = normalizeProductionData(production.data);

  const prodShots = allItems.filter((item) => {
    if (item.archivedAt !== null || item.type !== 'shot') return false;
    const sData = item.data as Partial<ShotItemData> | undefined;
    return (
      sData?.productionId === production.id ||
      production.links.includes(item.id) ||
      item.links.includes(production.id)
    );
  });

  const shotIdSet = new Set(prodShots.map((s) => s.id));
  const prodTakes = allItems.filter((item) => {
    if (item.archivedAt !== null || item.type !== 'take') return false;
    const tData = item.data as Partial<TakeItemData> | undefined;
    return (
      tData?.productionId === production.id ||
      (tData?.shotId ? shotIdSet.has(tData.shotId) : false)
    );
  });

  const takeCredits = prodTakes.reduce((sum, tk) => {
    const tData = tk.data as Partial<TakeItemData> | undefined;
    const val =
      typeof tData?.creditsSpent === 'number' &&
      Number.isFinite(tData.creditsSpent)
        ? Math.max(0, tData.creditsSpent)
        : 0;
    return sum + val;
  }, 0);

  const effectiveUsedCredits =
    prodTakes.length > 0 ? Math.round(takeCredits * 100) / 100 : data.creditsUsed;

  const credits =
    data.creditsBudget !== null && data.creditsBudget > 0
      ? {
          used: effectiveUsedCredits,
          budget: data.creditsBudget,
          unit: data.creditsUnit || 'credits',
          label: `${effectiveUsedCredits} of ${data.creditsBudget} ${
            data.creditsUnit || 'credits'
          }`,
        }
      : null;

  let shots: ProductionStatsSummary['shots'] = null;
  let runtime: ProductionStatsSummary['runtime'] = null;
  if (prodShots.length > 0) {
    const approved = prodShots.filter((s) => {
      const sData = s.data as Record<string, unknown> | undefined;
      return sData?.approved === true || sData?.status === 'approved';
    }).length;
    shots = {
      approved,
      total: prodShots.length,
      label: `${approved} of ${prodShots.length} shots approved`,
    };
    const totalSec = prodShots.reduce((acc, s) => {
      const sData = s.data as Record<string, unknown> | undefined;
      const dur =
        typeof sData?.durationSec === 'number' ? sData.durationSec : 0;
      return acc + Math.max(0, dur);
    }, 0);
    if (data.targetRuntime.trim() && (totalSec > 0 || prodShots.length > 0)) {
      runtime = {
        current: formatRuntimeSeconds(totalSec),
        target: data.targetRuntime.trim(),
        label: `${formatRuntimeSeconds(totalSec)} of ${data.targetRuntime.trim()}`,
      };
    }
  }

  return { credits, shots, runtime };
}

export function buildBoardCardFromPipelineStep(
  production: WorkspaceItem<ProductionItemData>,
  stage: ProductionStage,
  step: ProductionStageStep,
  columns: Column[]
): Task {
  const now = Date.now();
  const targetCol =
    columns.find((c) => c.id === 'col-todo')?.id ??
    columns[0]?.id ??
    'col-todo';
  const data = normalizeProductionData(production.data);

  return {
    id: makeUid('task'),
    columnId: targetCol,
    order: 999,
    title: step.title.trim() || stage.title,
    notes: `Production: ${production.title}\nStage: ${stage.title}`,
    priority: 'medium',
    progress: 0,
    dueDate: data.dueDate || getTodayIso(),
    tagIds: [],
    subtasks: [],
    attachmentsCount: 0,
    commentsCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    links: [production.id],
  };
}

export function sanitizeStageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return '';
}

export function createSeedPipelineTemplates(): WorkspaceItem<PipelineTemplateItemData>[] {
  const now = Date.now();

  const stage = (
    tplKey: string,
    idx: number,
    title: string,
    steps: string[],
    isGate = false
  ): PipelineTemplateStage => ({
    id: `seed-ts-${tplKey}-${idx + 1}`,
    title,
    isGate,
    steps,
  });

  return [
    {
      id: 'ptpl-seed-drama-episode',
      type: 'template',
      title: 'AI drama episode',
      body: '',
      tags: ['drama', 'video'],
      links: [],
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      data: {
        kind: 'Drama episode',
        stages: [
          stage('drama', 0, 'Concept and logline', [
            'Write one-sentence premise and stakes',
            'Define episode arc and ending beat',
            'Confirm visual tone and pacing',
            'Set target episode runtime',
          ]),
          stage('drama', 1, 'Script', [
            'Every scene has one conflict',
            'Every shot has one purpose',
            'Hook in the first 3 seconds',
            'Trim dialogue lines for natural pacing',
          ]),
          stage('drama', 2, 'Character and location references', [
            'Lock primary character turnarounds',
            'Save wardrobe and prop sheets per scene',
            'Build consistent location anchor stills',
            'Record lighting and lens notes',
          ]),
          stage('drama', 3, 'Storyboard stills', [
            'Generate key frame for every shot',
            'Check eyelines and screen direction',
            'Verify scene-to-scene visual transitions',
            'Number stills to match shot list',
          ]),
          stage(
            'drama',
            4,
            'Still approval',
            [
              'Stills match the character references',
              'Wardrobe and props are continuous',
              'Composition approved',
              'Aspect ratio fixed',
            ],
            true
          ),
          stage('drama', 5, 'Video generation by shot', [
            'Generate motion clips per approved still',
            'Pick cleanest take for each shot',
            'Check camera move smoothness',
            'Log credits spent per shot batch',
          ]),
          stage('drama', 6, 'Voice and dialogue', [
            'Generate or record character lines',
            'Match vocal tone to scene emotion',
            'Sync lip timing and pauses',
            'Clean breaths and mouth clicks',
          ]),
          stage('drama', 7, 'Edit and sound', [
            'Assemble rough cut to script order',
            'Tighten cuts on action and reaction',
            'Layer room tone, foley, and score',
            'Check emotional rhythm of transitions',
          ]),
          stage('drama', 8, 'Color and finishing', [
            'Match exposure and skin tones across cuts',
            'Apply consistent show LUT or grade',
            'Add titles, subtitles, and credits',
            'Render master video file',
          ]),
          stage(
            'drama',
            9,
            'Review and fixes',
            [
              'Check faces and hands',
              'Check product or label accuracy',
              'Check audio levels',
              'Confirm continuity across all scenes',
            ],
            true
          ),
          stage('drama', 10, 'Publish', [
            'Export platform aspect ratios',
            'Create episode thumbnail and title',
            'Write description and episode notes',
            'Archive prompts, stems, and project files',
          ]),
        ],
      },
    },
    {
      id: 'ptpl-seed-music-video',
      type: 'template',
      title: 'AI music video',
      body: '',
      tags: ['music', 'video'],
      links: [],
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      data: {
        kind: 'Music video',
        stages: [
          stage('mv', 0, 'Song analysis', [
            'Mark BPM, time signature, and section timestamps',
            'Note dynamic peaks, drops, and bridges',
            'Break down key lyric imagery',
            'Confirm clean master audio wav',
          ]),
          stage('mv', 1, 'Visual treatment', [
            'Define central visual metaphor or narrative',
            'Choose color palette and lighting mood',
            'Select motion style and editing tempo',
            'Map visual motifs to song sections',
          ]),
          stage('mv', 2, 'Storyboard', [
            'Sketch or frame shot sequence per chorus and verse',
            'Plan performance vs story cutaways',
            'Design transitions for musical drops',
            'Check shot durations against beat grid',
          ]),
          stage('mv', 3, 'Character and location references', [
            'Lock artist or protagonist reference sheets',
            'Generate costume and environment anchors',
            'Test lighting consistency across sets',
            'Organize prompt seeds and style weights',
          ]),
          stage(
            'mv',
            4,
            'Still approval',
            [
              'Stills match the character references',
              'Wardrobe and props are continuous',
              'Composition approved',
              'Aspect ratio fixed',
            ],
            true
          ),
          stage('mv', 5, 'Motion generation', [
            'Generate video clips for every storyboard frame',
            'Verify lip sync or performance timing',
            'Re-roll shots with artifacting or drift',
            'Select best motion takes into timeline bins',
          ]),
          stage('mv', 6, 'Edit to the beats', [
            'Cut footage tightly to bars and transients',
            'Build energy curve toward final chorus',
            'Balance fast cuts with breathing room',
            'Review full cut without stops',
          ]),
          stage('mv', 7, 'Sound finishing', [
            'Verify lossless master track alignment',
            'Layer subtle risers or visual sfx where needed',
            'Check loudness and true peak ceiling',
            'Test playback on headphones and speakers',
          ]),
          stage('mv', 8, 'Publish', [
            'Export 4K master and social cutdowns',
            'Prepare cover still and release caption',
            'Verify artist and collaborator credits',
            'Schedule release and archive project',
          ]),
        ],
      },
    },
    {
      id: 'ptpl-seed-ad-15s',
      type: 'template',
      title: 'AI ad, 15 seconds',
      body: '',
      tags: ['ad', 'video'],
      links: [],
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      data: {
        kind: 'Ad',
        stages: [
          stage('ad', 0, 'Brief', [
            'Confirm single product benefit and audience',
            'Collect brand assets, fonts, and pack shots',
            'Confirm required aspect ratios and CTA',
            'Record compliance or claim constraints',
          ]),
          stage('ad', 1, 'Concepts (3 to 5 different ideas)', [
            'Draft 3 to 5 distinct visual hooks',
            'Write one-line premise for each concept',
            'Check feasibility of product accuracy per idea',
            'Pick 1 to 2 concepts to script',
          ]),
          stage('ad', 2, 'Script and hook options', [
            'Every scene has one conflict',
            'Every shot has one purpose',
            'Hook in the first 3 seconds',
            'Time voiceover and supers inside 15 seconds',
          ]),
          stage('ad', 3, 'Storyboard', [
            'Frame opening hook, demo, and end card',
            'Mark safe zones for captions and UI overlays',
            'Check product placement in key frames',
            'Confirm exact beat timing to 15.0 seconds',
          ]),
          stage(
            'ad',
            4,
            'Still approval',
            [
              'Stills match the character references',
              'Wardrobe and props are continuous',
              'Composition approved',
              'Aspect ratio fixed',
            ],
            true
          ),
          stage('ad', 5, 'Shot generation', [
            'Generate hero shots with clean product geometry',
            'Generate B-roll and reaction inserts',
            'Keep alternate hook takes for A/B testing',
            'Track credits against production budget',
          ]),
          stage('ad', 6, 'Edit and sound', [
            'Cut tight 15-second timeline with strong open',
            'Add crisp voiceover, sfx, and music bed',
            'Place animated supers and final CTA end card',
            'Verify caption readability on phone screens',
          ]),
          stage(
            'ad',
            7,
            'Client review',
            [
              'Check faces and hands',
              'Check product or label accuracy',
              'Check audio levels',
              'Confirm brand messaging and legal copy',
            ],
            true
          ),
          stage('ad', 8, 'Export versions', [
            'Export 9:16, 4:5, and 16:9 masters',
            'Export hook variations with clear filenames',
            'Generate clean textless and captioned splits',
            'Deliver final files and log credits used',
          ]),
        ],
      },
    },
    {
      id: 'ptpl-seed-explainer',
      type: 'template',
      title: 'AI explainer',
      body: '',
      tags: ['explainer', 'video'],
      links: [],
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      data: {
        kind: 'Explainer',
        stages: [
          stage('explainer', 0, 'Research and script', [
            'Every scene has one conflict',
            'Every shot has one purpose',
            'Hook in the first 3 seconds',
            'Verify clear takeaway for a first-time viewer',
          ]),
          stage(
            'explainer',
            1,
            'Fact check',
            [
              'Verify every statistic, date, and source',
              'Confirm technical terms are accurate',
              'Check simplified analogies do not mislead',
              'Note required on-screen citations',
            ],
            true
          ),
          stage('explainer', 2, 'Storyboard', [
            'Pair each narration beat with a clear visual',
            'Keep diagrams focused on one concept per frame',
            'Plan visual metaphors for abstract ideas',
            'Check pacing of dense explanation sections',
          ]),
          stage('explainer', 3, 'Visual system', [
            'Lock typography, grid, and neutral palette',
            'Establish consistent illustration or render style',
            'Prepare reusable callout and label styles',
            'Test text contrast at phone resolution',
          ]),
          stage('explainer', 4, 'Generate and animate', [
            'Create scene plates and visual diagrams',
            'Animate motion cues synced to voiceover',
            'Check label spelling inside generated frames',
            'Render clean transitions between chapters',
          ]),
          stage('explainer', 5, 'Edit and finish', [
            'Record or polish narration and remove dead air',
            'Sync visual callouts to spoken keywords',
            'Balance music underscore below voiceover',
            'Add chapter markers and accurate captions',
          ]),
          stage('explainer', 6, 'Publish', [
            'Export high-bitrate master and captions file',
            'Create clear title and thumbnail still',
            'Include sources and links in description',
            'Archive script, assets, and project files',
          ]),
        ],
      },
    },
  ];
}
