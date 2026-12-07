import React, { useMemo, useState } from 'react';
import katex from 'katex';
import { Sigma, X, Check } from 'lucide-react';
import AutoResizeTextarea from '../AutoResizeTextarea';

interface MathRendererProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

/**
 * Renders a single LaTeX expression safely using KaTeX.
 * Falls back cleanly to formatted monospace text if expression has syntax errors.
 */
export const MathRenderer: React.FC<MathRendererProps> = ({
  latex,
  displayMode = false,
  className = '',
}) => {
  const renderedHtml = useMemo(() => {
    const clean = (latex || '').trim();
    if (!clean) return '';
    try {
      return katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return '';
    }
  }, [latex, displayMode]);

  if (!renderedHtml) {
    return (
      <code className={`px-1 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[0.9em] ${className}`}>
        {latex}
      </code>
    );
  }

  return (
    <span
      className={`${displayMode ? 'block my-1.5 overflow-x-auto text-center' : 'inline-block align-middle'} ${className}`}
      dangerouslySetInnerHTML={{ __html: renderedHtml }}
    />
  );
};

export interface FormulaSnippet {
  label: string;
  latex: string;
  preview: string;
  category: 'aljabar' | 'geometri' | 'kalkulus' | 'kimia_fisika';
}

export const FORMULA_SNIPPETS: FormulaSnippet[] = [
  { label: 'Pecahan a/b', latex: '\\frac{a}{b}', preview: 'a/b', category: 'aljabar' },
  { label: 'Pecahan Campuran', latex: '2\\frac{3}{4}', preview: '2 ¾', category: 'aljabar' },
  { label: 'Pangkat x²', latex: 'x^{2}', preview: 'x²', category: 'aljabar' },
  { label: 'Indeks Uₙ', latex: 'U_{n}', preview: 'Uₙ', category: 'aljabar' },
  { label: 'Invers f⁻¹(x)', latex: 'f^{-1}(x)', preview: 'f⁻¹(x)', category: 'aljabar' },
  { label: 'Akar Kuadrat', latex: '\\sqrt{x}', preview: '√x', category: 'aljabar' },
  { label: 'Akar Pangkat n', latex: '\\sqrt[3]{x}', preview: '∛x', category: 'aljabar' },
  { label: 'Rumus ABC', latex: 'x_{1,2} = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', preview: 'ABC', category: 'aljabar' },
  { label: 'Logaritma', latex: '\\log_{a} b', preview: 'logₐ b', category: 'aljabar' },
  { label: 'Himpunan', latex: '\\{x \\mid x \\in \\mathbb{R}\\}', preview: '{x | x ∈ ℝ}', category: 'aljabar' },
  { label: 'Matriks 2x2', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', preview: '(a b / c d)', category: 'aljabar' },
  { label: 'Derajat 90°', latex: '90^{\\circ}', preview: '90°', category: 'geometri' },
  { label: 'Sudut θ / α', latex: '\\sin \\theta = \\frac{y}{r}', preview: 'sin θ', category: 'geometri' },
  { label: 'Pi (π)', latex: '\\pi r^{2}', preview: 'πr²', category: 'geometri' },
  { label: 'Vektor', latex: '\\vec{v} = \\langle x, y \\rangle', preview: 'v⃗', category: 'geometri' },
  { label: 'Limit', latex: '\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1', preview: 'lim', category: 'kalkulus' },
  { label: 'Sigma (Σ)', latex: '\\sum_{i=1}^{n} x_i', preview: 'Σ xᵢ', category: 'kalkulus' },
  { label: 'Integral Tentu', latex: '\\int_{a}^{b} f(x)\\,dx', preview: '∫ f(x)dx', category: 'kalkulus' },
  { label: 'Turunan dy/dx', latex: '\\frac{dy}{dx}', preview: 'dy/dx', category: 'kalkulus' },
  { label: 'Kecepatan Sudut', latex: '\\omega = 2\\pi f', preview: 'ω = 2πf', category: 'kimia_fisika' },
  { label: 'Massa Jenis (ρ)', latex: '\\rho = \\frac{m}{V}', preview: 'ρ = m/V', category: 'kimia_fisika' },
  { label: 'Gaya Newton', latex: '\\Sigma F = m \\cdot a', preview: 'ΣF = m·a', category: 'kimia_fisika' },
  { label: 'Energi Kinetik', latex: 'E_k = \\frac{1}{2} m v^2', preview: '½mv²', category: 'kimia_fisika' },
  { label: 'Reaksi Panah', latex: '2H_2 + O_2 \\rightarrow 2H_2O', preview: '2H₂ + O₂ →', category: 'kimia_fisika' },
  { label: 'Kesetimbangan', latex: 'N_2 + 3H_2 \\rightleftharpoons 2NH_3', preview: '⇌', category: 'kimia_fisika' },
];

interface LatexBuilderModalProps {
  isOpen: boolean;
  initialLatex?: string;
  onClose: () => void;
  onInsert: (wrappedLatex: string) => void;
}

export const LatexBuilderModal: React.FC<LatexBuilderModalProps> = ({
  isOpen,
  initialLatex = '',
  onClose,
  onInsert,
}) => {
  const [latexInput, setLatexInput] = useState(initialLatex);
  const [isBlockMode, setIsBlockMode] = useState(false);
  const [activeCat, setActiveCat] = useState<FormulaSnippet['category'] | 'all'>('all');

  if (!isOpen) return null;

  const filtered = activeCat === 'all'
    ? FORMULA_SNIPPETS
    : FORMULA_SNIPPETS.filter((s) => s.category === activeCat);

  const handleConfirm = () => {
    const trimmed = latexInput.trim();
    if (!trimmed) return;
    // Strip existing delimiters if user typed them
    const pure = trimmed
      .replace(/^\$\$|\$\$$/g, '')
      .replace(/^\$|\$$/g, '')
      .trim();
    onInsert(isBlockMode ? `$$${pure}$$` : `$${pure}$`);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl overflow-hidden text-slate-800"
      >
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sigma className="w-4 h-4 text-indigo-300" />
            <h4 className="font-bold text-sm">Editor Rumus Matematika &amp; Eksakta (LaTeX / OMML)</h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* Category Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'aljabar', label: 'Aljabar & Matriks' },
                { id: 'geometri', label: 'Geometri & Trigono' },
                { id: 'kalkulus', label: 'Kalkulus & Sigma' },
                { id: 'kimia_fisika', label: 'Fisika & Kimia' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCat(cat.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                  activeCat === cat.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {/* Template Snippets */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto pr-1">
            {filtered.map((snip) => (
              <button
                key={snip.label}
                type="button"
                onClick={() => setLatexInput((prev) => (prev ? `${prev} ${snip.latex}` : snip.latex))}
                className="p-2 text-left rounded-xl border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 transition-colors cursor-pointer min-w-0"
              >
                <div className="font-bold text-[11px] text-slate-800 break-words [overflow-wrap:anywhere]">{snip.label}</div>
                <div className="text-[10px] font-mono text-indigo-700 break-words [overflow-wrap:anywhere] mt-0.5">{snip.preview}</div>
              </button>
            ))}
          </div>

          {/* Input */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="font-bold text-slate-700">Kode LaTeX (Otomatis dikonversi ke MS Word Equation saat Export)</label>
              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isBlockMode}
                  onChange={(e) => setIsBlockMode(e.target.checked)}
                  className="rounded text-indigo-600"
                />
                <span>Baris Terpisah (Display)</span>
              </label>
            </div>
            <AutoResizeTextarea
              value={latexInput}
              onChange={(e) => setLatexInput(e.target.value)}
              minRows={2}
              placeholder="Contoh: \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}"
              className="w-full max-w-full min-w-0 p-2.5 rounded-xl border border-slate-300 font-mono text-xs focus:outline-hidden focus:border-indigo-500"
            />
          </div>

          {/* Live KaTeX Preview */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 min-h-[54px] flex flex-col justify-center min-w-0 overflow-x-auto">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Pratinjau KaTeX:
            </span>
            <div className="text-sm text-slate-900 max-w-full break-words [overflow-wrap:anywhere]">
              {latexInput.trim() ? (
                <MathRenderer
                  latex={latexInput.replace(/^\$\$|\$\$$/g, '').replace(/^\$|\$$/g, '')}
                  displayMode={isBlockMode}
                />
              ) : (
                <span className="text-slate-400 italic text-xs">Klik template di atas atau ketik ekspresi LaTeX...</span>
              )}
            </div>
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!latexInput.trim()}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Sisipkan Rumus</span>
          </button>
        </div>
      </div>
    </div>
  );
};
