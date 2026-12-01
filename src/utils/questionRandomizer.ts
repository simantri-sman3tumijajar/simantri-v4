import { CbtQuestionItem } from '../types/cbtSecurity';
import { MCQQuestionItem } from '../types';

/**
 * 32-bit Murmur/Mulberry PRNG Implementation for Deterministic Randomization
 */
function stringToHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (Math.imul(31, hash) + str.charCodeAt(i)) | 0;
  }
  return hash;
}

function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RandomizedOption {
  displayLabel: 'A' | 'B' | 'C' | 'D' | 'E';
  originalIndex: number;
  originalKey: string;
  text: string;
}

export interface RandomizedQuestion {
  originalId: string;
  studentQuestionNumber: number; // Nomor urut di layar siswa (1..N)
  originalQuestionNumber: number; // Nomor urut asli di bank soal guru
  pertanyaan: string;
  options: RandomizedOption[];
  waktuMaksimalDetik?: number;
  gambarUrl?: string;
  kategori?: string;
}

/**
 * Seeded Fisher-Yates Shuffle for Questions & Options
 * Menggunakan kombinasi StudentID + ExamID sebagai Seed unik.
 */
export function generateDeterministicStudentExam(
  originalQuestions: CbtQuestionItem[],
  studentId: string,
  examId: string,
  shuffleOptions: boolean = true
): RandomizedQuestion[] {
  const seedString = `${studentId}_${examId}_simantri_secure_v4`;
  const seedNum = stringToHash(seedString);
  const prng = mulberry32(seedNum);

  const shuffledQuestions = [...originalQuestions];

  for (let i = shuffledQuestions.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    [shuffledQuestions[i], shuffledQuestions[j]] = [shuffledQuestions[j], shuffledQuestions[i]];
  }

  const optionLabels: Array<'A' | 'B' | 'C' | 'D' | 'E'> = ['A', 'B', 'C', 'D', 'E'];

  return shuffledQuestions.map((q, qIndex) => {
    const qSeedNum = stringToHash(`${seedString}_q_${q.id || q.nomor}`);
    const qPrng = mulberry32(qSeedNum);

    const baseOptions = q.pilihan.map((text, idx) => ({
      originalIndex: idx,
      originalKey: optionLabels[idx] || String.fromCharCode(65 + idx),
      text,
    }));

    if (shuffleOptions && baseOptions.length > 1) {
      for (let i = baseOptions.length - 1; i > 0; i--) {
        const j = Math.floor(qPrng() * (i + 1));
        [baseOptions[i], baseOptions[j]] = [baseOptions[j], baseOptions[i]];
      }
    }

    const randomizedOptions: RandomizedOption[] = baseOptions.map((opt, optIdx) => ({
      displayLabel: optionLabels[optIdx] || 'A',
      originalIndex: opt.originalIndex,
      originalKey: opt.originalKey,
      text: opt.text,
    }));

    return {
      originalId: q.id,
      studentQuestionNumber: qIndex + 1,
      originalQuestionNumber: q.nomor,
      pertanyaan: q.pertanyaan,
      options: randomizedOptions,
      waktuMaksimalDetik: q.waktuMaksimalDetik,
      gambarUrl: q.gambarUrl,
      kategori: q.kategori,
    };
  });
}

/**
 * Validasi dan konversi jawaban siswa dari label layar ('A'..'E') ke kunci jawaban asli guru
 */
export function resolveStudentAnswerToOriginalKey(
  randomizedQuestion: RandomizedQuestion,
  chosenDisplayLabel: string
): { originalKey: string; isCorrect: boolean } | null {
  const matchedOption = randomizedQuestion.options.find(
    (opt) => opt.displayLabel.toUpperCase() === chosenDisplayLabel.toUpperCase()
  );
  if (!matchedOption) return null;

  return {
    originalKey: matchedOption.originalKey,
    isCorrect: false,
  };
}

/**
 * Deterministic Fisher-Yates permutation for SiMantri's MCQQuestionItem options (PG & PG_KOMPLEKS)
 * Returning display->original key map so student selection maps cleanly back to master key.
 */
export function shuffleMcqItemOptionsDeterministic(
  item: MCQQuestionItem,
  studentId: string,
  examId: string
): { item: MCQQuestionItem; displayToOriginalKeyMap: Record<string, string> } {
  const optionKeys: Array<'A' | 'B' | 'C' | 'D' | 'E'> = ['A', 'B', 'C', 'D', 'E'];
  const defaultMap: Record<string, string> = { A: 'A', B: 'B', C: 'C', D: 'D', E: 'E' };

  if (item.modelSoal && item.modelSoal !== 'PG' && item.modelSoal !== 'PG_KOMPLEKS') {
    return { item, displayToOriginalKeyMap: defaultMap };
  }

  const filledEntries = optionKeys
    .map((k) => ({
      originalKey: k,
      text: (item.pilihan as any)?.[k] || '',
      img: item.pilihanGambarUrl?.[k],
    }))
    .filter((entry) => Boolean(entry.text && String(entry.text).trim().length > 0));

  if (filledEntries.length <= 1) {
    return { item, displayToOriginalKeyMap: defaultMap };
  }

  const seed = `${studentId}_${examId}_qopt_${item.nomor}_${(item.soal || '').slice(0, 24)}`;
  const prng = mulberry32(stringToHash(seed));
  const permuted = [...filledEntries];
  for (let i = permuted.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    [permuted[i], permuted[j]] = [permuted[j], permuted[i]];
  }

  const nextPilihan: any = { A: '', B: '', C: '', D: '', E: '' };
  const nextGambar: any = {};
  const displayToOriginalKeyMap: Record<string, string> = {};

  permuted.forEach((entry, idx) => {
    const displayKey = optionKeys[idx];
    nextPilihan[displayKey] = entry.text;
    if (entry.img) {
      nextGambar[displayKey] = entry.img;
    }
    displayToOriginalKeyMap[displayKey] = entry.originalKey;
  });

  return {
    item: {
      ...item,
      pilihan: nextPilihan,
      ...(Object.keys(nextGambar).length > 0 ? { pilihanGambarUrl: nextGambar } : {}),
    },
    displayToOriginalKeyMap,
  };
}

