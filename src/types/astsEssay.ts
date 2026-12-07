import type { Assessment, EssayRubricItem, ReadingPassage } from '../types';

export type AstsSubjectProfile = 'umum' | 'bahasa' | 'eksakta' | 'lampung';
export type AstsPaperSize = 'F4' | 'A4';

export interface AstsSubQuestion {
  id: string;
  label: string; // e.g., 'a', 'b', 'c'
  html: string;
  plainText: string;
  answerHtml?: string;
  maxScore?: number;
}

export interface AstsMediaAsset {
  id: string;
  dataUrl: string;
  position: 'stimulus' | 'before_stem' | 'inline' | 'after_stem' | 'sub_question' | 'answer_key';
  subLabel?: string;
  caption?: string;
  widthPx?: number;
  heightPx?: number;
  isCorruptOrDark?: boolean;
  warning?: string;
}

export interface AstsAksaraSegment {
  id: string;
  text: string;
  fontFamily: string;
  mode: 'unicode' | 'font_kaganga';
  latinSource?: string;
  location: 'stimulus' | 'question' | 'sub_question' | 'answer_key';
}

export interface AstsStimulusGroup {
  id: string;
  instruksi?: string;
  judul?: string;
  teksHtml: string;
  plainText: string;
  sumber?: string;
  gambarUrl?: string;
  nomorAwal: number;
  nomorAkhir: number;
}

export interface AstsEssayItem {
  id: string;
  number: number;
  stimulusGroup?: AstsStimulusGroup;
  stimulusGroupId?: string;
  questionHtml: string;
  subQuestions: AstsSubQuestion[];
  images: AstsMediaAsset[];
  mathBlocks: string[];
  aksaraLampungSegments: AstsAksaraSegment[];
  answerKeyHtml: string;
  scoringRubric: string;
  maxScore: number;
  subjectProfile: AstsSubjectProfile;
  toleranceNotes?: string;
}

export interface AstsEssayBank {
  id: string;
  assessmentId?: string;
  title: string;
  jenis: 'ASTS' | 'STS';
  tahunAjaran: string;
  semester: 'Ganjil' | 'Genap';
  kelas: string;
  mataPelajaran: string;
  guruId?: string;
  guruPengampu: string;
  hariTanggal: string;
  pukul: string;
  waktuMenit: number;
  kktp: number;
  instructionText: string;
  subjectProfile: AstsSubjectProfile;
  paperSize: AstsPaperSize;
  includeDottedAnswerSheet: boolean;
  dottedLinesCount: number;
  renderAksaraAsImage: boolean;
  items: AstsEssayItem[];
  stimulusGroups: AstsStimulusGroup[];
  totalMaxScore: number;
  updatedAt: string;
}

export interface AstsEliminationAudit {
  headerFooterStripped: boolean;
  kopSuratEliminated: boolean;
  examIdentityEliminated: boolean;
  dottedAnswerAreaEliminated: boolean;
  eliminatedLinesCount: number;
  eliminatedImagesCount: number;
}

export interface AstsReconciliationEntry {
  number: number;
  hasQuestion: boolean;
  hasAnswerKey: boolean;
  status: 'matched' | 'missing_key' | 'orphan_key';
  keySubLabelsMatched: string[];
}

export interface AstsOrphanAnswerEntry {
  originalNumber: number;
  answerKeyHtml: string;
  scoringRubric: string;
  maxScore?: number;
  subAnswers?: Record<string, string>;
  images?: AstsMediaAsset[];
}

export interface AstsParseResult {
  items: AstsEssayItem[];
  stimulusGroups: AstsStimulusGroup[];
  orphanAnswers: AstsOrphanAnswerEntry[];
  eliminationAudit: AstsEliminationAudit;
  inferredMetadata: {
    judul?: string;
    mataPelajaran?: string;
    kelas?: string;
    hariTanggal?: string;
    pukul?: string;
    waktuMenit?: number;
    tahunAjaran?: string;
    semester?: 'Ganjil' | 'Genap';
    instructionText?: string;
  };
  matchSummary: {
    totalQuestions: number;
    matchedKeys: number;
    missingKeys: number;
    orphanKeys: number;
    matchPercentage: number;
    entries: AstsReconciliationEntry[];
  };
  warnings: string[];
  modeUsed: 'single_inline' | 'single_split' | 'dual_files';
}

export function inferSubjectProfileFromName(subjectName?: string): AstsSubjectProfile {
  const lower = (subjectName || '').toLowerCase();
  if (lower.includes('lampung')) return 'lampung';
  if (
    lower.includes('matematika') ||
    lower.includes('fisika') ||
    lower.includes('kimia') ||
    lower.includes('ipa') ||
    lower.includes('kalkulus')
  ) {
    return 'eksakta';
  }
  if (
    lower.includes('bahasa indonesia') ||
    lower.includes('bahasa inggris') ||
    lower.includes('sastra') ||
    lower.includes('english')
  ) {
    return 'bahasa';
  }
  return 'umum';
}

function stripHtmlTagsForRubric(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * Converts an AstsEssayBank into a standard SiMantri Assessment
 * so it integrates seamlessly with MassGrading, RaportSTS, and Firebase/State persistence.
 */
export function astsBankToAssessment(
  bank: AstsEssayBank,
  existing?: Assessment | null
): Assessment {
  const sortedItems = [...bank.items].sort((a, b) => a.number - b.number);

  const essayRubrik: EssayRubricItem[] = sortedItems.map((item) => {
    const subText =
      item.subQuestions.length > 0
        ? '\n' + item.subQuestions.map((sq) => `${sq.label}. ${sq.html}`).join('\n')
        : '';

    const stemImg = item.images.find(
      (img) => img.position === 'before_stem' || img.position === 'after_stem' || img.position === 'inline'
    );
    const keyImg = item.images.find((img) => img.position === 'answer_key');

    const subKeyText =
      item.subQuestions.some((sq) => sq.answerHtml?.trim())
        ? item.subQuestions
            .filter((sq) => sq.answerHtml?.trim())
            .map((sq) => `${sq.label}. ${sq.answerHtml}`)
            .join('\n')
        : '';

    const combinedAnswer = [item.answerKeyHtml, subKeyText].filter(Boolean).join('\n').trim();

    return {
      nomor: item.number,
      soal: `${item.questionHtml}${subText}`.trim(),
      kunciJawaban: combinedAnswer || stripHtmlTagsForRubric(item.scoringRubric || ''),
      catatanJawaban: item.scoringRubric || undefined,
      toleransiJawaban: item.toleranceNotes || undefined,
      skorMaks: item.maxScore || 0,
      gambarSoalUrl: stemImg?.dataUrl,
      kunciGambarUrl: keyImg?.dataUrl,
    };
  });

  const readingPassages: ReadingPassage[] = bank.stimulusGroups.map((sg) => {
    const terkait: number[] = [];
    for (let n = sg.nomorAwal; n <= sg.nomorAkhir; n++) terkait.push(n);
    return {
      id: sg.id,
      judul: sg.judul,
      instruksi: sg.instruksi,
      teks: sg.teksHtml,
      konten: sg.teksHtml,
      sumber: sg.sumber,
      gambarUrl: sg.gambarUrl,
      nomorAwal: sg.nomorAwal,
      nomorAkhir: sg.nomorAkhir,
      nomorSoalTerkait: terkait,
    };
  });

  const totalScore = sortedItems.reduce((sum, it) => sum + (Number(it.maxScore) || 0), 0);

  return {
    ...(existing || {}),
    id: bank.assessmentId || existing?.id || bank.id || `asm-${Date.now()}`,
    guruId: bank.guruId || existing?.guruId,
    jenis: 'ASTS',
    metode_ujian: existing?.metode_ujian || 'PAPER',
    judul:
      bank.title ||
      `LEMBAR SOAL STS ${bank.semester.toUpperCase()} - ${bank.mataPelajaran.toUpperCase()}`,
    mataPelajaran: bank.mataPelajaran,
    kelas: bank.kelas,
    fase: /XII|12|XI|11/i.test(bank.kelas) ? 'Fase F' : 'Fase E',
    tahunAjaran: bank.tahunAjaran,
    semester: bank.semester,
    hariTanggal: bank.hariTanggal || '-',
    pukul: bank.pukul || '07.30 - 09.00 WIB',
    waktuMenit: bank.waktuMenit || 90,
    guruPengampu: bank.guruPengampu,
    kktp: bank.kktp || existing?.kktp || 75,
    jumlahSoal: sortedItems.length,
    bobotMaksimal: totalScore > 0 ? totalScore : 100,
    petunjukUmum: bank.instructionText || 'Jawab dan jelaskan Soal berikut dengan tepat dan jelas!',
    essayRubrik,
    mcqQuestions: existing?.mcqQuestions || [],
    readingPassages: readingPassages.length > 0 ? readingPassages : undefined,
    submissions: existing?.submissions || [],
    kertasSize: bank.paperSize,
    renderAksaraAsImage: bank.renderAksaraAsImage,
    createdAt: existing?.createdAt || new Date().toISOString(),
    astsEssayBank: {
      ...bank,
      totalMaxScore: totalScore,
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Hydrates an AstsEssayBank from an existing SiMantri Assessment.
 */
export function assessmentToAstsBank(asm: Assessment): AstsEssayBank {
  if (asm.astsEssayBank && asm.astsEssayBank.items?.length >= 0) {
    return {
      ...asm.astsEssayBank,
      assessmentId: asm.id,
      mataPelajaran: asm.mataPelajaran || asm.astsEssayBank.mataPelajaran,
      kelas: asm.kelas || asm.astsEssayBank.kelas,
      tahunAjaran: asm.tahunAjaran || asm.astsEssayBank.tahunAjaran,
      semester: asm.semester || asm.astsEssayBank.semester,
    };
  }

  const profile = inferSubjectProfileFromName(asm.mataPelajaran);
  const stimulusGroups: AstsStimulusGroup[] = (asm.readingPassages || []).map((rp) => ({
    id: rp.id,
    judul: rp.judul,
    instruksi: rp.instruksi,
    teksHtml: rp.teks || rp.konten || '',
    plainText: stripHtmlTagsForRubric(rp.teks || rp.konten || ''),
    sumber: rp.sumber,
    gambarUrl: rp.gambarUrl,
    nomorAwal: rp.nomorAwal,
    nomorAkhir: rp.nomorAkhir,
  }));

  const items: AstsEssayItem[] = (asm.essayRubrik || []).map((rub, idx) => {
    const nomor = rub.nomor || idx + 1;
    const matchedStim = stimulusGroups.find((sg) => nomor >= sg.nomorAwal && nomor <= sg.nomorAkhir);
    const images: AstsMediaAsset[] = [];
    if (rub.gambarSoalUrl) {
      images.push({
        id: `img-q-${nomor}`,
        dataUrl: rub.gambarSoalUrl,
        position: 'after_stem',
      });
    }
    if (rub.kunciGambarUrl) {
      images.push({
        id: `img-k-${nomor}`,
        dataUrl: rub.kunciGambarUrl,
        position: 'answer_key',
      });
    }

    const mathBlocks: string[] = [];
    const mathMatches = `${rub.soal || ''} ${rub.kunciJawaban || ''}`.match(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g);
    if (mathMatches) mathBlocks.push(...mathMatches);

    const aksaraSegments: AstsAksaraSegment[] = [];
    if (
      /[\uA930-\uA95F]/.test(rub.soal || '') ||
      /class=["'][^"']*aksara-lampung/i.test(rub.soal || '')
    ) {
      aksaraSegments.push({
        id: `aks-${nomor}`,
        text: stripHtmlTagsForRubric(rub.soal || ''),
        fontFamily: 'Aksara Lampung',
        mode: /[\uA930-\uA95F]/.test(rub.soal || '') ? 'unicode' : 'font_kaganga',
        location: 'question',
      });
    }

    return {
      id: `asts-item-${asm.id}-${nomor}`,
      number: nomor,
      stimulusGroup: matchedStim,
      stimulusGroupId: matchedStim?.id,
      questionHtml: rub.soal || '',
      subQuestions: [],
      images,
      mathBlocks,
      aksaraLampungSegments: aksaraSegments,
      answerKeyHtml: rub.kunciJawaban || '',
      scoringRubric: rub.catatanJawaban || '',
      maxScore: Number(rub.skorMaks) || 20,
      subjectProfile: profile,
      toleranceNotes: rub.toleransiJawaban,
    };
  });

  const totalMaxScore = items.reduce((s, it) => s + (Number(it.maxScore) || 0), 0);

  return {
    id: `bank-${asm.id}`,
    assessmentId: asm.id,
    title: asm.judul || `ASTS ${asm.semester} - ${asm.mataPelajaran}`,
    jenis: 'ASTS',
    tahunAjaran: asm.tahunAjaran,
    semester: asm.semester,
    kelas: asm.kelas,
    mataPelajaran: asm.mataPelajaran,
    guruId: asm.guruId,
    guruPengampu: asm.guruPengampu,
    hariTanggal: asm.hariTanggal || '-',
    pukul: asm.pukul || '07.30 - 09.00 WIB',
    waktuMenit: asm.waktuMenit || 90,
    kktp: asm.kktp || 75,
    instructionText: asm.petunjukUmum || 'Jawab dan jelaskan Soal berikut dengan tepat dan jelas!',
    subjectProfile: profile,
    paperSize: asm.kertasSize || 'F4',
    includeDottedAnswerSheet: true,
    dottedLinesCount: 14,
    renderAksaraAsImage: Boolean(asm.renderAksaraAsImage),
    items,
    stimulusGroups,
    totalMaxScore,
    updatedAt: asm.createdAt || new Date().toISOString(),
  };
}
