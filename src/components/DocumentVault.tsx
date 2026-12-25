import React, { useState, useEffect, useRef, useId } from 'react';
import { 
  ShieldCheck, 
  Lock, 
  Cpu, 
  AlertCircle, 
  RefreshCw, 
  Sparkles, 
  X,
  ArrowRight
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTaxStore, type TaxStoreState } from '../store/useTaxStore';
import { apiFetch } from '../services/apiClient';
import { formatINR } from '../utils/taxCalculator';
import { 
  SecurityBadge, 
  UploadDropzone, 
  ProcessingPipeline, 
  DocumentAttachment, 
  CopilotPanel, 
  ProcessingHero,
  ProcessingLogs,
  AnimatedSuccessCheckmark,
  VerificationMetric,
  SummaryCard,
  DeductionChip
} from './vault/VaultComponents';
import { DocumentPreviewModal } from './dashboard/DashboardComponents';
import { SmartDocumentChecklist } from './SmartDocumentChecklist';
import { mapExtractionToStore, type MappedDeductionKey } from './vault/extractionMapping';
import { parseForm16Text, type Form16Fields } from '../utils/form16/parseForm16Text';

type AiConsentReason = 'image' | 'unreadable' | 'unrecognised';

interface AiConsentState {
  reason: AiConsentReason;
  fileName: string;
  run: () => void;
}

const CONSENT_REASON_TEXT: Record<AiConsentReason, string> = {
  image: "Photos and scans can't be read on your device.",
  unreadable: "This PDF couldn't be read on your device (it may be a scan, protected, or damaged).",
  unrecognised: "This doesn't look like a standard TRACES Form 16, so it couldn't be read on your device.",
};

const MAX_UPLOAD_MB = 3;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

// Phone photos of a Form 16 are routinely 4-12 MB at 4000px+, far beyond what a
// Gemini OCR pass needs. Re-encode anything over the cap as a JPEG whose longest
// edge is 2200px -- still crisp enough to read 8pt PAN/TDS figures -- so users
// can upload a photo straight from the camera roll instead of getting rejected.
const DOWNSCALE_MAX_EDGE = 2200;
const DOWNSCALE_JPEG_QUALITY = 0.85;

async function downscaleImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size <= MAX_UPLOAD_BYTES) return file;
  if (typeof createImageBitmap !== 'function') return file;

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, DOWNSCALE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', DOWNSCALE_JPEG_QUALITY)
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.(png|jpe?g|webp|heic)$/i, '') + '.jpg', { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}

interface DocumentVaultProps {
  onFileUpload: (fileText: string) => void;
  setActiveStep?: (step: number) => void;
  onViewExtractedFields?: () => void;
}

// Module-level interval ID storage so background compilation timer ticks
// are shared across React component mount / unmount lifecycle routes.
let activeProcessingInterval: NodeJS.Timeout | null = null;

// Bumped on every new upload and on cancel, so an in-flight extraction flow
// can tell it was superseded/cancelled and skip writing its result to the
// store once its pending fetches finally resolve.
let processingGeneration = 0;

// A Form 16 still being read belongs to the person who uploaded it: never let it land on another profile.
useTaxStore.subscribe((state, prev) => {
  if (state.activeProfileId === prev.activeProfileId) return;
  processingGeneration++;
  if (activeProcessingInterval) clearInterval(activeProcessingInterval);
  activeProcessingInterval = null;
  useTaxStore.setState({
    ingestionState: 'IDLE',
    isBackgroundProcessing: false,
    backgroundProgress: 0,
    backgroundStatusMessage: '',
  });
});

async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `${fallback} (HTTP ${res.status})`;
    try {
      const json = JSON.parse(text);
      return json.error || json.message || `${fallback} (HTTP ${res.status})`;
    } catch {
      return text.length < 120 ? text : `${fallback} (HTTP ${res.status})`;
    }
  } catch {
    return `${fallback} (HTTP ${res.status})`;
  }
}

export type UploadViewState = 'empty' | 'uploading' | 'completed';

export function uploadViewState(
  state: TaxStoreState['ingestionState'] | (string & {})
): UploadViewState {
  if (state === 'COMPLETED') return 'completed';
  if (state === 'IDLE' || state === 'ERROR') return 'empty';
  return 'uploading';
}

export default function DocumentVault({ onFileUpload, setActiveStep, onViewExtractedFields }: DocumentVaultProps) {
  const incomeProfile = useTaxStore((state) => state.incomeProfile);
  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const setIncomeProfile = useTaxStore((state) => state.setIncomeProfile);
  const updateDeduction = useTaxStore((state) => state.updateDeduction);

  // Grab global background processing variables from persistent Zustand store
  const isBackgroundProcessing = useTaxStore((state) => state.isBackgroundProcessing);
  const backgroundProgress = useTaxStore((state) => state.backgroundProgress);
  const backgroundStatusMessage = useTaxStore((state) => state.backgroundStatusMessage);
  const uploadedFiles = useTaxStore((state) => state.uploadedFiles) || [];
  const ingestionState = useTaxStore((state) => state.ingestionState);
  const formType = useTaxStore((state) => state.formType);
  const isSignedIn = useTaxStore((s) => s.authMode) === 'GOOGLE';
  const storageLabel = isSignedIn ? 'Saved to your TaxSense account' : 'Kept in this browser tab only';

  const setBackgroundProcessing = useTaxStore((state) => state.setBackgroundProcessing);
  const setBackgroundProgress = useTaxStore((state) => state.setBackgroundProgress);
  const setBackgroundStatusMessage = useTaxStore((state) => state.setBackgroundStatusMessage);
  const setIngestionState = useTaxStore((state) => state.setIngestionState);
  const addUploadedFile = useTaxStore((state) => state.addUploadedFile);
  const removeUploadedFile = useTaxStore((state) => state.removeUploadedFile);
  const updateUploadedFile = useTaxStore((state) => state.updateUploadedFile);
  const clearUploadedFiles = useTaxStore((state) => state.clearUploadedFiles);
  const setRawForm16Text = useTaxStore((state) => state.setRawForm16Text);
  const setForm16Reading = useTaxStore((state) => state.setForm16Reading);

  const [dragActive, setDragActive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  
  const [activeFileName, setActiveFileName] = useState<string | null>(null);
  const [activeFileSize, setActiveFileSize] = useState<string | null>(null);
  const [showPasteArea, setShowPasteArea] = useState(false);
  const [manualRawText, setManualRawText] = useState('');
  const [isPasteProcessing, setIsPasteProcessing] = useState(false);
  const [activePreviewDoc, setActivePreviewDoc] = useState<any>(null);
  const [userExpandedPhases, setUserExpandedPhases] = useState<Record<number, boolean>>({ 1: true, 2: false, 3: false });
  const [aiConsent, setAiConsent] = useState<AiConsentState | null>(null);
  const consentHeadingId = useId();
  const sendToGeminiRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (aiConsent) {
      sendToGeminiRef.current?.focus();
    }
  }, [aiConsent]);

  useEffect(() => {
    if (!aiConsent || activePreviewDoc !== null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleConsentCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [aiConsent, activePreviewDoc]);

  // Auto-expand active phase during processing
  useEffect(() => {
    if (['UPLOADING', 'OCR'].includes(ingestionState)) {
      setUserExpandedPhases({ 1: true, 2: false, 3: false });
    } else if (ingestionState === 'EXTRACTING') {
      setUserExpandedPhases({ 1: false, 2: true, 3: false });
    } else if (['VERIFYING', 'GENERATING_RETURN'].includes(ingestionState)) {
      setUserExpandedPhases({ 1: false, 2: false, 3: true });
    } else if (ingestionState === 'COMPLETED') {
      setUserExpandedPhases({ 1: false, 2: false, 3: false });
    }
  }, [ingestionState]);

  // Derive dynamic state for view elements
  const uploadPercentage = backgroundProgress;
  const statusMessage = backgroundStatusMessage || 'Waiting for document...';
  
  const uploadState = uploadViewState(ingestionState);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      processFile(e.target.files[0]);
    }
  };

  const failIngestion = (message: string) => {
    setBackgroundProcessing(false);
    setIngestionState('ERROR');
    setBackgroundProgress(0);
    setErrorMessage(message);
  };

  // Safe cancellation
  const cancelProcessing = () => {
    processingGeneration++;
    if (activeProcessingInterval) {
      clearInterval(activeProcessingInterval);
      activeProcessingInterval = null;
    }
    setAiConsent(null);
    setIsPasteProcessing(false);
    setBackgroundProcessing(false);
    setIngestionState('IDLE');
    setBackgroundProgress(0);
    setBackgroundStatusMessage('Filing pipeline cancelled by user.');
    setActiveFileName(null);
    setActiveFileSize(null);
  };

  const handleConsentConfirm = () => {
    if (!aiConsent) return;
    const { run } = aiConsent;
    setAiConsent(null);
    run();
  };

  const handleConsentCancel = () => {
    setAiConsent(null);
    cancelProcessing();
  };

  const finishLocalExtraction = (
    data: Form16Fields,
    fileName: string,
    fileSize: string,
    rawText: string,
    pages: number = 1
  ) => {
    setBackgroundProgress(100);
    setBackgroundProcessing(false);
    setIngestionState('COMPLETED');
    setBackgroundStatusMessage('Your Form 16 was read on this device. Nothing was uploaded.');
    validateAndStoreTaxData(data, fileName, fileSize, rawText, pages);
  };

  const validateAndStoreTaxData = (data: any, fileName: string, fileSize: string, rawText: string, pages: number = 1) => {
    const reading = mapExtractionToStore(data);
    const { income, deductions } = reading;

    // Update Zustand store (single source of truth)
    setIncomeProfile(income);

    for (const [key, value] of Object.entries(deductions) as [MappedDeductionKey, number][]) {
      updateDeduction(key, value);
    }

    // Register document in workspace files history
    // No confidence score comes back from extraction, so derive an honest
    // one from how many of the core fields the document actually carried
    // rather than asserting a fixed number.
    const coreFields = [income.employerName, income.pan, income.grossSalary, income.tdsDeducted];
    const filledCoreFields = coreFields.filter((v) => v !== '' && v !== 0).length;
    const extractionConfidence = Math.round((filledCoreFields / coreFields.length) * 100);

    addUploadedFile({
      id: 'file-' + Date.now(),
      name: fileName,
      size: fileSize,
      employer: income.employerName,
      financialYear: 'FY 2025-26',
      pages,
      uploadTime: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      status: 'Verified',
      confidence: extractionConfidence
    });

    setRawForm16Text(rawText);
    setForm16Reading(reading);
    onFileUpload(rawText);
  };

  const runTextAiExtraction = async (
    fileName: string,
    fileSize: string,
    text: string,
    myGeneration: number
  ) => {
    if (myGeneration !== processingGeneration) return;
    setErrorMessage(null);
    setBackgroundProcessing(true);
    setIngestionState('UPLOADING');
    setBackgroundProgress(15);
    setBackgroundStatusMessage('Uploading your document securely...');

    if (activeProcessingInterval) clearInterval(activeProcessingInterval);

    // Call the extract API concurrently
    const extractPromise = apiFetch('/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }).then(async res => {
      if (!res.ok) {
        const errMsg = await extractErrorMessage(res, 'Structured extraction failed');
        throw new Error(errMsg);
      }
      return res.json();
    });

    let pct = 15;
    const intervalId = setInterval(async () => {
      if (myGeneration !== processingGeneration) {
        clearInterval(intervalId);
        if (activeProcessingInterval === intervalId) {
          activeProcessingInterval = null;
        }
        return;
      }

      pct = Math.min(100, pct + Math.floor(Math.random() * 20) + 10);
      setBackgroundProgress(pct);
      
      if (pct === 100) {
        clearInterval(intervalId);
        if (activeProcessingInterval === intervalId) {
          activeProcessingInterval = null;
        }
        
        try {
          const result = await extractPromise;
          if (myGeneration !== processingGeneration) return; // cancelled or superseded while awaiting
          if (!result || !result.success || !result.data) {
            throw new Error(result?.error || 'Gemini returned invalid or missing structured data.');
          }

          setBackgroundProcessing(false);
          setIngestionState('COMPLETED');
          setBackgroundStatusMessage('Your Form 16 has been successfully processed.');

          validateAndStoreTaxData(result.data, fileName, fileSize, text, 1);
        } catch (err: any) {
          if (myGeneration !== processingGeneration) return; // cancelled or superseded while awaiting
          failIngestion(err?.message || 'AI extraction failed. Try manual copy/paste.');
        }
      } else if (pct < 35) {
        setIngestionState('OCR');
        setBackgroundStatusMessage('Reading your document...');
      } else if (pct < 65) {
        setIngestionState('EXTRACTING');
        setBackgroundStatusMessage('Reading your Form 16 with Gemini...');
      } else if (pct < 85) {
        setIngestionState('VERIFYING');
        setBackgroundStatusMessage('Extracting salary, deductions and tax details...');
      } else {
        setIngestionState('GENERATING_RETURN');
        setBackgroundStatusMessage('Formatting extracted fields...');
      }
    }, 250);
    activeProcessingInterval = intervalId;
  };

  const executeExtractionFlow = async (fileName: string, fileSize: string, text: string) => {
    const myGeneration = ++processingGeneration;
    if (activeProcessingInterval) {
      clearInterval(activeProcessingInterval);
      activeProcessingInterval = null;
    }
    setAiConsent(null);
    setErrorMessage(null);

    const parsed = parseForm16Text(text);
    if (parsed) {
      try {
        finishLocalExtraction(parsed, fileName, fileSize, text, 1);
      } catch (err: any) {
        if (myGeneration !== processingGeneration) return;
        failIngestion(err?.message || 'Local extraction failed. Try manual copy/paste.');
      }
      return;
    }

    setBackgroundProcessing(false);
    setIngestionState('IDLE');
    setBackgroundProgress(0);
    setAiConsent({
      reason: 'unrecognised',
      fileName,
      run: () => {
        void runTextAiExtraction(fileName, fileSize, text, myGeneration);
      },
    });
  };

  const runDocumentAiExtraction = async (originalFile: File, myGeneration: number) => {
    if (myGeneration !== processingGeneration) return;
    if (activeProcessingInterval) {
      clearInterval(activeProcessingInterval);
      activeProcessingInterval = null;
    }
    setErrorMessage(null);

    let file = originalFile;
    if (originalFile.size > MAX_UPLOAD_BYTES) {
      setBackgroundStatusMessage('Optimising your photo for upload...');
      try {
        file = await downscaleImage(originalFile);
      } catch {
        // Fall through to the size check below with the original file.
      }
      if (myGeneration !== processingGeneration) return;
    }
    const sizeStr = `${(file.size / 1024).toFixed(1)} KB`;
    setActiveFileSize(sizeStr);

    // Vercel serverless functions reject request bodies over 4.5 MB at the edge
    // (413, before our handler runs), and base64 inflates the file by ~33%, so
    // the largest document that can actually reach /api/extract-pdf is ~3.3 MB.
    if (file.size > MAX_UPLOAD_BYTES) {
      failIngestion(`This file is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Maximum upload size is ${MAX_UPLOAD_MB} MB — try a smaller scan, or paste the text instead.`);
      return;
    }

    try {
      setBackgroundProcessing(true);
      setIngestionState('UPLOADING');
      setBackgroundProgress(15);
      setBackgroundStatusMessage('Uploading your document securely...');

      // Convert file to base64 for fast, reliable JSON transmission
      const fileBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = reader.result as string;
          resolve(res.split(',')[1] || '');
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      if (myGeneration !== processingGeneration) return;

      // Non-blocking background fetch of document text via JSON POST
      const responsePromise = apiFetch('/api/extract-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64,
          mimeType: file.type || 'application/pdf',
        }),
      });

      if (activeProcessingInterval) clearInterval(activeProcessingInterval);

      // Progressive loading ticks
      let pct = 15;
      const intervalId = setInterval(() => {
        if (myGeneration !== processingGeneration) {
          clearInterval(intervalId);
          if (activeProcessingInterval === intervalId) {
            activeProcessingInterval = null;
          }
          return;
        }
        pct = Math.min(95, pct + Math.floor(Math.random() * 8) + 2);
        setBackgroundProgress(pct);
        if (pct < 35) {
          setIngestionState('UPLOADING');
          setBackgroundStatusMessage('Uploading your document securely...');
        } else if (pct < 55) {
          setIngestionState('OCR');
          setBackgroundStatusMessage('Reading your document...');
        } else if (pct < 75) {
          setIngestionState('EXTRACTING');
          setBackgroundStatusMessage('Reading your Form 16 with Gemini...');
        } else if (pct < 88) {
          setIngestionState('VERIFYING');
          setBackgroundStatusMessage('Extracting salary, deductions and tax details...');
        } else {
          setIngestionState('GENERATING_RETURN');
          setBackgroundStatusMessage('Formatting extracted fields...');
        }
      }, 300);
      activeProcessingInterval = intervalId;

      const response = await responsePromise;
      if (myGeneration !== processingGeneration) return; // cancelled or superseded while awaiting
      if (!response.ok) {
        const errMsg = await extractErrorMessage(response, 'Failed to extract PDF content');
        throw new Error(errMsg);
      }

      const result = await response.json();
      if (myGeneration !== processingGeneration) return;
      if (!result.text) {
        throw new Error('PDF parsed empty.');
      }

      // Call the structured extraction API to parse text with Gemini
      setBackgroundStatusMessage('Extracting fields with Gemini...');
      
      let data = null;

      const extractResponse = await apiFetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: result.text }),
      });
      if (myGeneration !== processingGeneration) return;

      if (!extractResponse.ok) {
        const errMsg = await extractErrorMessage(extractResponse, 'Failed to extract structured parameters');
        throw new Error(errMsg);
      }

      const extractResult = await extractResponse.json();
      if (myGeneration !== processingGeneration) return;
      if (extractResult.success && extractResult.data) {
        data = extractResult.data;
      } else {
        throw new Error(extractResult.error || 'Structured data missing in API response.');
      }

      clearInterval(intervalId);
      if (activeProcessingInterval === intervalId) {
        activeProcessingInterval = null;
      }

      if (data) {
        setBackgroundProgress(100);
        setBackgroundProcessing(false);
        setIngestionState('COMPLETED');
        setBackgroundStatusMessage('Your Form 16 has been successfully processed.');

        validateAndStoreTaxData(data, file.name, sizeStr, result.text, 3);
      } else {
        throw new Error('Tax Ingestion Failed: Structured details could not be parsed.');
      }
    } catch (err: any) {
      if (myGeneration !== processingGeneration) return; // cancelled or superseded while awaiting
      if (activeProcessingInterval) {
        clearInterval(activeProcessingInterval);
        activeProcessingInterval = null;
      }
      console.error('PDF ingestion error:', err);
      failIngestion(err?.message || "We couldn't read this document. Please upload another copy or use manual raw text entry.");
    }
  };

  const processFile = async (originalFile: File) => {
    const myGeneration = ++processingGeneration;
    if (activeProcessingInterval) {
      clearInterval(activeProcessingInterval);
      activeProcessingInterval = null;
    }
    setAiConsent(null);
    setErrorMessage(null);

    const isPdf =
      originalFile.type === 'application/pdf' ||
      /\.pdf$/i.test(originalFile.name);
    const isImage =
      !isPdf &&
      (originalFile.type.startsWith('image/') ||
        /\.(png|jpe?g|webp)$/i.test(originalFile.name));

    const originalSizeStr = `${(originalFile.size / 1024).toFixed(1)} KB`;
    setActiveFileName(originalFile.name);
    setActiveFileSize(originalSizeStr);

    if (isPdf) {
      setBackgroundProcessing(true);
      setIngestionState('OCR');
      setBackgroundProgress(25);
      setBackgroundStatusMessage('Reading your Form 16 on this device...');

      let extracted: { text: string; pages: number } | null = null;
      try {
        await import('../utils/form16/pdfWorker');
        const { extractPdfText } = await import('../utils/form16/pdfText');
        const bytes = new Uint8Array(await originalFile.arrayBuffer());
        extracted = await extractPdfText(bytes);
      } catch {
        extracted = null;
      }

      if (myGeneration !== processingGeneration) return;

      if (extracted) {
        const parsed = parseForm16Text(extracted.text);
        if (parsed) {
          try {
            finishLocalExtraction(
              parsed,
              originalFile.name,
              originalSizeStr,
              extracted.text,
              extracted.pages
            );
          } catch (err: any) {
            if (myGeneration !== processingGeneration) return;
            failIngestion(
              err?.message ||
                "We couldn't read this document. Please upload another copy or use manual raw text entry."
            );
          }
          return;
        }
      }

      const reason: AiConsentReason =
        extracted && extracted.text.trim() ? 'unrecognised' : 'unreadable';
      setBackgroundProcessing(false);
      setIngestionState('IDLE');
      setBackgroundProgress(0);
      setAiConsent({
        reason,
        fileName: originalFile.name,
        run: () => {
          void runDocumentAiExtraction(originalFile, myGeneration);
        },
      });
      return;
    }

    if (isImage) {
      setBackgroundProcessing(false);
      setIngestionState('IDLE');
      setBackgroundProgress(0);
      setAiConsent({
        reason: 'image',
        fileName: originalFile.name,
        run: () => {
          void runDocumentAiExtraction(originalFile, myGeneration);
        },
      });
      return;
    }

    // Direct text files or csv fallback
    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        if (myGeneration !== processingGeneration) return;
        const text = event.target?.result as string;
        if (!text || !text.trim()) {
          failIngestion('This file appears to be empty. Please upload a valid Form 16 or paste the text directly.');
          return;
        }
        executeExtractionFlow(originalFile.name, originalSizeStr, text);
      };
      reader.onerror = () => {
        if (myGeneration !== processingGeneration) return;
        failIngestion('Failed to read files. Try copying raw text.');
      };
      reader.readAsText(originalFile);
    } catch (err: any) {
      if (myGeneration !== processingGeneration) return;
      failIngestion('Failed to read files. Try copying raw text.');
    }
  };

  const runPasteAiExtraction = async (
    submittedText: string,
    fileName: string,
    fileSize: string,
    myGeneration: number
  ) => {
    if (myGeneration !== processingGeneration) return;
    setErrorMessage(null);
    setIsPasteProcessing(true);
    setBackgroundProcessing(true);
    setIngestionState('UPLOADING');
    setBackgroundProgress(30);
    setBackgroundStatusMessage('Uploading raw payload securely...');

    try {
      const response = await apiFetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: submittedText }),
      });
      if (myGeneration !== processingGeneration) return;

      if (!response.ok) {
        const errMsg = await extractErrorMessage(response, 'Failed to extract structured parameters');
        throw new Error(errMsg);
      }

      const result = await response.json();
      if (myGeneration !== processingGeneration) return;
      if (!result.success || !result.data) {
        throw new Error(result.error || 'Structured data missing in API response.');
      }

      setBackgroundProgress(100);
      setBackgroundProcessing(false);
      setIngestionState('COMPLETED');
      setBackgroundStatusMessage('Your raw Form 16 has been processed.');
      
      validateAndStoreTaxData(
        result.data, 
        fileName, 
        fileSize, 
        submittedText, 
        1
      );
      setShowPasteArea(false);
      setManualRawText('');
    } catch (err: any) {
      if (myGeneration !== processingGeneration) return;
      failIngestion(err?.message || 'Direct text extraction failed. Please review values.');
    } finally {
      if (myGeneration === processingGeneration) {
        setIsPasteProcessing(false);
      }
    }
  };

  const handleManualTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualRawText.trim()) return;

    const submittedText = manualRawText;
    const myGeneration = ++processingGeneration;
    if (activeProcessingInterval) {
      clearInterval(activeProcessingInterval);
      activeProcessingInterval = null;
    }

    setAiConsent(null);
    setErrorMessage(null);

    const fileName = 'Manual_Extraction_Import.txt';
    const fileSize = `${(submittedText.length / 1024).toFixed(1)} KB`;
    const parsed = parseForm16Text(submittedText);
    if (parsed) {
      try {
        finishLocalExtraction(parsed, fileName, fileSize, submittedText, 1);
        setShowPasteArea(false);
        setManualRawText('');
      } catch (err: any) {
        if (myGeneration !== processingGeneration) return;
        failIngestion(err?.message || 'Direct text extraction failed. Please review values.');
      }
      return;
    }

    setIsPasteProcessing(false);
    setBackgroundProcessing(false);
    setIngestionState('IDLE');
    setBackgroundProgress(0);
    setAiConsent({
      reason: 'unrecognised',
      fileName,
      run: () => {
        void runPasteAiExtraction(submittedText, fileName, fileSize, myGeneration);
      },
    });
  };

  const deleteFile = (id: string) => {
    removeUploadedFile(id);
    // Clear calculations to empty if no files remain
    if (uploadedFiles.length <= 1) {
      setForm16Reading(null);
      setIngestionState('IDLE');
      setBackgroundProgress(0);
      setBackgroundProcessing(false);
      setIncomeProfile({
        grossSalary: 0,
        otherIncome: 0,
        tdsDeducted: 0,
        employerName: '',
        pfContribution: 0,
        basicSalary: 0,
      });
      updateDeduction('80C', 0);
      updateDeduction('80D', 0);
      updateDeduction('HRA exemption', 0);
      updateDeduction('section24b', 0);
    }
  };

  // Determine progressive checklist mapping
  const timelineProgress = [
    { label: 'Upload received', completed: ['COMPLETED', 'GENERATING_RETURN', 'VERIFYING', 'EXTRACTING', 'OCR', 'UPLOADING'].includes(ingestionState) },
    { label: 'OCR completed', completed: ['COMPLETED', 'GENERATING_RETURN', 'VERIFYING', 'EXTRACTING', 'OCR'].includes(ingestionState) },
    { label: 'Reading salary', completed: ['COMPLETED', 'GENERATING_RETURN', 'VERIFYING', 'EXTRACTING'].includes(ingestionState) },
    { label: 'PAN read', completed: ['COMPLETED', 'GENERATING_RETURN', 'VERIFYING', 'EXTRACTING'].includes(ingestionState) },
    { label: 'Reading employer', completed: ['COMPLETED', 'GENERATING_RETURN', 'VERIFYING'].includes(ingestionState) },
    { label: 'Reading HRA and PF', completed: ['COMPLETED', 'GENERATING_RETURN', 'VERIFYING'].includes(ingestionState) },
    { label: 'Reading deductions', completed: ['COMPLETED', 'GENERATING_RETURN'].includes(ingestionState) },
    { label: 'Ready for review', completed: ['COMPLETED'].includes(ingestionState) }
  ];

  const renderHeader = () => (
    <div className="space-y-2 py-4 text-left">
      <span className="text-[10px] text-blue-600 dark:text-blue-500 font-bold uppercase tracking-wider font-mono block">AY 2026-27 Secure Workspace</span>
      <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-white">Document Vault</h1>
      <p className="text-xs text-slate-650 dark:text-slate-400 max-w-2xl leading-relaxed">
        Upload your Form 16 to read your salary, TDS, and deduction figures for your calculation.
      </p>
    </div>
  );

  const consentPanel = aiConsent ? (
    <section
      aria-labelledby={consentHeadingId}
      className="bg-slate-900/90 dark:bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 text-left shadow-lg backdrop-blur-xl"
    >
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 shrink-0 mt-0.5">
          <AlertCircle className="w-4 h-4" />
        </div>
        <div className="space-y-1.5 flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id={consentHeadingId} className="text-sm font-bold text-slate-100">
              Send this document to Google Gemini?
            </h3>
            <span className="text-[11px] font-mono text-slate-400 truncate max-w-xs">
              {aiConsent.fileName}
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            {CONSENT_REASON_TEXT[aiConsent.reason]}{' '}
            If you continue, it goes over an encrypted connection to Google&apos;s Gemini AI to be read, and is not stored by TaxSense. You&apos;ll check every value before it is used.
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={handleConsentCancel}
          className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/[0.04] text-slate-400 font-bold text-xs rounded-xl cursor-pointer"
        >
          Cancel
        </button>
        <button
          ref={sendToGeminiRef}
          type="button"
          onClick={handleConsentConfirm}
          className="px-6 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600 text-white font-bold text-xs rounded-xl cursor-pointer shadow-lg active:scale-98 transition-all flex items-center gap-1.5"
        >
          <span>Send to Gemini</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </section>
  ) : null;

  // ----------------------------------------------------
  // MUTUALLY EXCLUSIVE STATE 1: EMPTY / IDLE / ERROR
  // ----------------------------------------------------
  if (uploadState === 'empty') {
    return (
      <div className="space-y-8 font-sans">
        {renderHeader()}
        
        {uploadedFiles.length === 0 ? (
          // First-time Ingestion View (Clean & Centered)
          <div className="max-w-6xl mx-auto space-y-8">
            <UploadDropzone 
              onFileDrop={processFile}
              onPasteClick={() => setShowPasteArea(!showPasteArea)}
              onSampleClick={() => executeExtractionFlow('Demo_Form_16_Salaried.txt', '12 KB', 'FORM 16 DEMO: Gross Salary: 8,50,000, 80C: 1,50,000, 80D: 25,000')}
              errorMessage={errorMessage}
            />

            {consentPanel}

            <AnimatePresence>
              {showPasteArea && (
                <motion.div 
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 text-left"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-200">Paste Form 16 Text</h3>
                    <button 
                      onClick={() => setShowPasteArea(false)} 
                      className="p-1 text-slate-500 hover:text-slate-350 rounded-lg hover:bg-white/5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <form onSubmit={handleManualTextSubmit} className="space-y-4">
                    <textarea
                      aria-label="Form 16 text"
                      value={manualRawText}
                      onChange={(e) => setManualRawText(e.target.value)}
                      placeholder="Paste the raw text content of your Form 16 here..."
                      className="w-full h-48 bg-slate-950/80 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 font-mono focus:outline-none focus:border-blue-500/50 placeholder-slate-600 resize-none"
                      autoFocus
                    />
                    <div className="flex justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => setShowPasteArea(false)}
                        className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/[0.04] text-slate-400 font-bold text-xs rounded-xl cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!manualRawText.trim() || isPasteProcessing}
                        className="px-6 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600 text-white font-bold text-xs rounded-xl cursor-pointer shadow-lg active:scale-98 transition-all flex items-center gap-1.5"
                      >
                        {isPasteProcessing ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Analyzing...</span>
                          </>
                        ) : (
                          <>
                            <span>Submit Payload</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Privacy & Trust Assurances */}
            <div className="flex flex-wrap items-center justify-center gap-3 pt-6 border-t border-slate-900/50">
              <SecurityBadge icon={Lock} text={storageLabel} />
              <SecurityBadge icon={Cpu} text="Read on your device first" />
              <SecurityBadge icon={ShieldCheck} text="Raw files never stored" />
              <SecurityBadge icon={RefreshCw} text="Encrypted transmission" />
              <SecurityBadge icon={Sparkles} text="Automatic field extraction" />
            </div>
          </div>
        ) : (
          // Multi-document Vault Workspace View
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start text-left">
            {/* Left Column (65%) */}
            <div className="lg:col-span-2 space-y-6">
              <UploadDropzone 
                onFileDrop={processFile}
                onPasteClick={() => setShowPasteArea(!showPasteArea)}
                onSampleClick={() => executeExtractionFlow('Demo_Form_16_Salaried.txt', '12 KB', 'FORM 16 DEMO: Gross Salary: 8,50,000, 80C: 1,50,000, 80D: 25,000')}
                errorMessage={errorMessage}
              />

              {consentPanel}

              <AnimatePresence>
                {showPasteArea && (
                  <motion.div 
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 text-left"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-200">Paste Form 16 Text</h3>
                      <button 
                        onClick={() => setShowPasteArea(false)} 
                        className="p-1 text-slate-500 hover:text-slate-350 rounded-lg hover:bg-white/5 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <form onSubmit={handleManualTextSubmit} className="space-y-4">
                      <textarea
                        aria-label="Form 16 text"
                        value={manualRawText}
                        onChange={(e) => setManualRawText(e.target.value)}
                        placeholder="Paste the raw text content of your Form 16 here..."
                        className="w-full h-48 bg-slate-950/80 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 font-mono focus:outline-none focus:border-blue-500/50 placeholder-slate-600 resize-none"
                        autoFocus
                      />
                      <div className="flex justify-end gap-3">
                        <button
                          type="button"
                          onClick={() => setShowPasteArea(false)}
                          className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/[0.04] text-slate-400 font-bold text-xs rounded-xl cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!manualRawText.trim() || isPasteProcessing}
                          className="px-6 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600 text-white font-bold text-xs rounded-xl cursor-pointer shadow-lg active:scale-98 transition-all flex items-center gap-1.5"
                        >
                          {isPasteProcessing ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Analyzing...</span>
                            </>
                          ) : (
                            <>
                              <span>Submit Payload</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="space-y-3 pt-4">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider pl-1">Parsed Vault Attachments</h3>
                <div className="space-y-3">
                  {uploadedFiles.map((file) => (
                    <DocumentAttachment 
                      key={file.id}
                      file={file}
                      onPreview={() => setActivePreviewDoc(file)}
                      onDelete={() => deleteFile(file.id)}
                      onRename={(newName) => updateUploadedFile(file.id, newName)}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column (35%) */}
            <div className="space-y-6">
              <CopilotPanel 
                incomeProfile={incomeProfile}
                confirmedDeductions={confirmedDeductions}
                onActionClick={() => setActiveStep?.(4)}
              />
            </div>
          </div>
        )}

        <DocumentPreviewModal 
          isOpen={activePreviewDoc !== null}
          onClose={() => setActivePreviewDoc(null)}
          document={activePreviewDoc || {}}
        />
      </div>
    );
  }

  // ----------------------------------------------------
  // MUTUALLY EXCLUSIVE STATE 2 & 3: UPLOADING / PROCESSING
  // ----------------------------------------------------
  if (uploadState === 'uploading') {
    return (
      <div className="space-y-8 font-sans animate-fade-in">
        {renderHeader()}
        
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start text-left">
          {/* Left Column - Hero and Live Logs */}
          <div className="lg:col-span-2 space-y-6">
            <ProcessingHero 
              ingestionState={ingestionState}
              backgroundProgress={backgroundProgress}
              backgroundStatusMessage={backgroundStatusMessage}
              onCancel={cancelProcessing}
            />

            <ProcessingLogs ingestionState={ingestionState} />
          </div>

          {/* Right Column - Ingestion Pipeline Stepper */}
          <div className="space-y-6">
            <ProcessingPipeline 
              ingestionState={ingestionState} 
              backgroundProgress={backgroundProgress} 
            />
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // MUTUALLY EXCLUSIVE STATE 4: SUCCESS
  // ----------------------------------------------------
  return (
    <div className="space-y-8 max-w-6xl mx-auto font-sans py-2">
      <motion.div 
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="space-y-6 text-left"
      >
        {/* 1. Success Hero */}
        <div className="bg-white/80 dark:bg-[#060A10]/70 border border-slate-200/80 dark:border-white/[0.06] rounded-3xl p-6 md:p-8 shadow-md backdrop-blur-xl relative overflow-hidden flex flex-col sm:flex-row sm:items-center gap-6">
          <div className="absolute inset-0 bg-gradient-radial from-emerald-500/10 via-transparent to-transparent pointer-events-none blur-2xl" />
          
          <AnimatedSuccessCheckmark />
          
          <div className="space-y-1 flex-1">
            <div className="flex items-center justify-between">
              <h3 className="text-xl md:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Fields read from your Form 16</h3>
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 dark:text-emerald-400 font-mono bg-emerald-500/15 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                Figures Read
              </span>
            </div>
            <p className="text-xs md:text-sm text-slate-600 dark:text-slate-400 font-medium leading-relaxed">
              We read the available salary, deduction, and TDS fields from your document. Please check every value before continuing.
            </p>
            <div className="flex items-center gap-2 pt-2 text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider font-mono select-none">
              <span>Check every value</span>
              <span>•</span>
              <span>{storageLabel}</span>
            </div>
          </div>
        </div>

        {/* 2. Grouped Metrics (Employer, PAN, Form, Salary, Status) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          <VerificationMetric 
            label="Employer Name" 
            value={incomeProfile?.employerName || 'Not read'} 
          />
          <VerificationMetric 
            label="Taxpayer PAN" 
            value={incomeProfile?.pan || 'Not read'} 
          />
          <VerificationMetric 
            label="ITR Form" 
            value={formType || 'ITR-1'} 
            type="info"
          />
          <VerificationMetric
            label="Gross Salary"
            value={typeof incomeProfile?.grossSalary === 'number' ? formatINR(incomeProfile.grossSalary) : 'Not read'}
            type="success"
          />
          <VerificationMetric 
            label="Status" 
            value="Ready to Check" 
            type="status"
          />
        </div>

        {/* 3. Extraction Summaries Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <SummaryCard
            title="Employer & PAN Read"
            items={[
              { label: 'Employer name read — please check', verified: !!incomeProfile?.employerName, type: 'identity' },
              { label: 'PAN read — please check', verified: !!incomeProfile?.pan, type: 'identity' },
            ]}
          />

          <SummaryCard
            title="Income & TDS Read"
            items={[
              { label: 'Gross salary read — please check', verified: !!incomeProfile?.grossSalary, type: 'salary' },
              { label: 'Ready for tax calculation', verified: !!incomeProfile?.grossSalary, type: 'tax' },
              { label: 'TDS amount read — please check', verified: !!incomeProfile?.tdsDeducted, type: 'tax' }
            ]}
          />

          {/* Advanced Actions and Payload Details Panel */}
          <div className="p-5 bg-white/80 dark:bg-slate-900/40 border border-slate-200/80 dark:border-white/[0.06] rounded-2xl flex flex-col justify-between gap-4 text-left shadow-sm backdrop-blur-xl">
            <div className="space-y-1.5">
              <h5 className="text-[10px] font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-widest font-mono">Parsed Payload</h5>
              <p className="text-xs text-slate-600 dark:text-slate-400 font-medium leading-relaxed">
                Check the raw text read from your document and the fields mapped from it.
              </p>
            </div>
            <button
              onClick={onViewExtractedFields}
              className="w-full py-2.5 bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.06] text-slate-800 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all cursor-pointer text-center select-none active:scale-98"
            >
              View Extracted Data
            </button>
          </div>
        </div>

        {/* 4. Detected Deductions Section */}
        {Object.keys(confirmedDeductions || {}).some(k => confirmedDeductions[k] > 0) && (
          <div className="bg-white/80 dark:bg-[#060A10]/70 border border-slate-200/80 dark:border-white/[0.06] rounded-2xl p-5 space-y-3 backdrop-blur-xl shadow-sm">
            <h4 className="text-[10.5px] font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-widest font-mono border-b border-slate-200/80 dark:border-white/[0.04] pb-2">
              Deductions Read (Please Check)
            </h4>
            <div className="flex flex-wrap gap-2.5">
              {Object.keys(confirmedDeductions || {})
                .filter(k => confirmedDeductions[k] > 0 && k !== 'hraExemption')
                .map(key => {
                  const displayNames: Record<string, string> = {
                    '80C': 'Section 80C',
                    '80D': 'Section 80D',
                    '80CCD(1B)': 'Section 80CCD(1B)',
                    '80CCD(2)': 'Section 80CCD(2)',
                    '80DD': 'Section 80DD',
                    '80U': 'Section 80U',
                    '80DDB': 'Section 80DDB',
                    '80E': 'Section 80E',
                    '80EEA': 'Section 80EEA',
                    '80GG': 'Section 80GG',
                    '80TTA': 'Section 80TTA',
                    '80TTB': 'Section 80TTB',
                    '80G': 'Section 80G',
                    '80CCH': 'Section 80CCH',
                    'section24b': 'Section 24(b) (Housing Loan)',
                    'section24bLetOut': 'Section 24(b) (Let Out)'
                  };
                  return (
                    <DeductionChip 
                      key={key}
                      sectionCode={displayNames[key] || key}
                      value={formatINR(confirmedDeductions[key])}
                      label={key}
                    />
                  );
                })
              }
            </div>
          </div>
        )}

        {/* Smart Missing Document Audit Checklist */}
        <SmartDocumentChecklist />

        {/* 5. Bottom Guidance Action Buttons Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-6 border-t border-slate-200 dark:border-white/[0.06] w-full">
          <button
            onClick={() => setActiveStep?.(4)}
            className="h-12 px-8 bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-extrabold text-xs uppercase tracking-wider rounded-xl cursor-pointer active:scale-98 transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-500/20"
          >
            <span>Continue to Tax Calculation</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            onClick={() => {
              setIngestionState('IDLE');
              setBackgroundProgress(0);
              setBackgroundProcessing(false);
              clearUploadedFiles();
            }}
            className="h-12 px-6 bg-slate-100/80 dark:bg-slate-900/60 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.06] text-slate-700 dark:text-slate-300 font-bold text-xs uppercase tracking-wider rounded-xl transition-all duration-200 active:scale-98 select-none focus:outline-none cursor-pointer"
          >
            Clear & Upload New File
          </button>
        </div>
      </motion.div>
    </div>
  );
}
