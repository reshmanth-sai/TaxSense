import { create } from 'zustand';
import { persist, createJSONStorage, StateStorage } from 'zustand/middleware';
import { useState, useEffect } from 'react';
import { TaxData, CapitalGainsSummary, TaxpayerDetails } from '../types';
import { buildTaxData, calculateTax, limit80D } from '../utils/taxCalculator';
import { lotsFromTransactions } from '../utils/capitalGains/fifoEngine';
import type { MappedExtractionResult } from '../components/vault/extractionMapping';

// K11-FU1: the cloud copy leaves out lots; rebuild them from the trades exactly as the upload does.
function withLots<T>(profile: T): T {
  const summary = (profile as any)?.capitalGainsSummary;
  if (!summary || Array.isArray(summary.lots) || !Array.isArray(summary.transactions)) return profile;
  return { ...profile, capitalGainsSummary: { ...summary, lots: lotsFromTransactions(summary.transactions) } };
}

let activePersistenceMode: 'GUEST' | 'GOOGLE' | null = null;

// Session-scoped storage (sessionStorage) with automatic legacy migration.
// Storing sensitive financial PII in sessionStorage ONLY for GUEST mode ensures
// authenticated Google workspaces live server-side in Neon rather than browser
// storage, while guest data is automatically scrubbed when the tab closes.
export const sessionCacheStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === 'undefined') return null;
    if (sessionStorage.getItem('taxsense_incognito') === 'true') {
      return null;
    }
    // Check sessionStorage first
    const sessionVal = sessionStorage.getItem(name);
    if (sessionVal !== null) return sessionVal;

    // Migrate from legacy localStorage if present, then scrub legacy entry
    try {
      const legacyVal = localStorage.getItem(name);
      if (legacyVal !== null) {
        sessionStorage.setItem(name, legacyVal);
        localStorage.removeItem(name);
        return legacyVal;
      }
    } catch {
      // Ignore storage access exceptions
    }
    return null;
  },
  setItem: (name, value) => {
    if (typeof window === 'undefined') return;
    if (
      activePersistenceMode === 'GUEST' &&
      sessionStorage.getItem('taxsense_incognito') !== 'true'
    ) {
      sessionStorage.setItem(name, value);
    } else {
      sessionStorage.removeItem(name);
    }
    // Ensure sensitive PII does not linger in persistent localStorage
    try {
      localStorage.removeItem(name);
    } catch {}
  },
  removeItem: (name) => {
    if (typeof window === 'undefined') return;
    sessionStorage.removeItem(name);
    try {
      localStorage.removeItem(name);
    } catch {}
  },
};


export function useTaxStoreHydrated() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    setHydrated(true);
  }, []);
  return hydrated;
}

export interface UploadedFile {
  id: string;
  name: string;
  size: string;
  employer: string;
  financialYear: string;
  /** Page count, when the document was parsed and reported one. */
  pages?: number;
  uploadTime: string;
  status: 'Verified' | 'Attached' | 'Failed' | 'Processing';
  confidence: number;
}

const isDev = typeof window !== 'undefined' &&
   Boolean(window.location?.search?.includes('demo=true'));

export const defaultUploadedFiles: UploadedFile[] = isDev ? [
  {
    id: 'mohit-form16-default',
    name: 'Form_16_Mohit_FY25-26.pdf',
    size: '254 KB',
    employer: 'Acme Corp Technologies',
    financialYear: 'FY 2025-26',
    pages: 3,
    uploadTime: 'Jul 4, 19:40',
    status: 'Verified',
    confidence: 99
  }
] : [];

export interface IncomeProfile extends TaxpayerDetails {
  grossSalary: number;
  tdsDeducted: number;
  basicSalary: number;
  hraReceived: number;
  standardDeduction: number;
  otherIncome: number;
  employerName?: string;
  employeeName?: string;
  pan?: string;
  pfContribution?: number;
  stcg?: number;
  ltcg?: number;
  assessmentYear?: string;
  /** Populated when stcg/ltcg above were derived from an uploaded broker
   * statement rather than typed in manually -- the Schedule 112A audit
   * trail. stcg/ltcg themselves remain the numbers the calculator reads and
   * stay directly editable afterward (see setCapitalGainsSummary). */
  capitalGainsSummary?: CapitalGainsSummary;
}

export interface ConfirmedDeductions {
  '80C': number;
  '80D': number;
  'HRA exemption': number;
  '80CCD(1B)': number;
  '80CCD(2)'?: number;
  '80DD'?: number;
  '80U'?: number;
  '80DDB'?: number;
  '80E'?: number;
  '80EEA'?: number;
  '80GG'?: number;
  '80TTA'?: number;
  '80TTB'?: number;
  '80G'?: number;
  '80CCH'?: number;
  'section24bLetOut'?: number;
  section24b?: number;
  // CamelCase fallback for convenience
  hraExemption?: number;
}

export interface ChatMessageItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface FilingHistoryItem {
  id: string;
  date: string;
  grossSalary: number;
  totalDeductions: number;
  netTaxPaid: number;
  recommendedRegime: 'NEW' | 'OLD';
  formType: 'ITR-1' | 'ITR-2';
  taxData?: TaxData;
}

// Must match MAX_FILING_HISTORY_ITEMS in services/db/authRepository.ts.
export const MAX_FILING_HISTORY = 50;

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  providerId: string;
  createdAt: string;
}

export interface TaxProfile {
  id: string;
  name: string;
  relation: 'Self' | 'Spouse' | 'Parent' | 'Dependent';
  pan?: string;
  incomeProfile: IncomeProfile;
  confirmedDeductions: ConfirmedDeductions;
  uploadedFiles: UploadedFile[];
  chatHistory?: ChatMessageItem[];
  formType?: 'ITR-1' | 'ITR-2';
  multiHouse?: boolean;
  foreignAssets?: boolean;
}

export type CurrentStep = 'HOME' | 'LANDING' | 'CONFIRM_EXTRACTION' | 'CHAT_QA' | 'FINAL_EXPORT';

export interface TaxStoreState {
  incomeProfile: IncomeProfile;
  confirmedDeductions: ConfirmedDeductions;
  chatHistory: ChatMessageItem[];
  currentStep: CurrentStep;
  isExtracting: boolean;
  isChatLoading: boolean;
  formType: 'ITR-1' | 'ITR-2';
  multiHouse: boolean;
  foreignAssets: boolean;
  theme?: 'light' | 'dark';
  filingHistory: FilingHistoryItem[];
  isBackgroundProcessing: boolean;
  backgroundStatusMessage: string;
  backgroundProgress: number;
  uploadedFiles: UploadedFile[];
  ingestionState: 'IDLE' | 'UPLOADING' | 'OCR' | 'EXTRACTING' | 'VERIFYING' | 'GENERATING_RETURN' | 'COMPLETED' | 'ERROR';
  incognito: boolean;
  isFloatingAIChatOpen: boolean;

  taxProfiles: TaxProfile[];
  activeProfileId: string;
  switchProfile: (profileId: string) => void;
  addTaxProfile: (profile: TaxProfile) => void;

  isPrivacyBlurred: boolean;
  togglePrivacyBlur: () => void;

  
  addUploadedFile: (file: UploadedFile) => void;
  removeUploadedFile: (id: string) => void;
  updateUploadedFile: (id: string, name: string) => void;
  clearUploadedFiles: () => void;
  setIngestionState: (val: 'IDLE' | 'UPLOADING' | 'OCR' | 'EXTRACTING' | 'VERIFYING' | 'GENERATING_RETURN' | 'COMPLETED' | 'ERROR') => void;
  
  setIncomeProfile: (profile: Partial<IncomeProfile>) => void;
  /** Sets the capital gains summary and seeds stcg/ltcg from its totals in
   * one action -- this is the one-time "AI/parse extracts" moment. After
   * this, stcg/ltcg go back through the ordinary setIncomeProfile path and
   * can diverge from the summary; see isReconciledWithSummary in
   * fifoEngine.ts. Pass undefined to remove an uploaded statement (leaves
   * stcg/ltcg untouched -- non-destructive, matches "always editable"). */
  setCapitalGainsSummary: (summary: CapitalGainsSummary | undefined) => void;
  updateDeduction: (key: keyof ConfirmedDeductions, value: number) => void;
  /** Pass profileId for a message that may arrive after the user has switched to another person. */
  addChatMessage: (message: ChatMessageItem, profileId?: string) => void;
  setStep: (step: CurrentStep) => void;
  setIsExtracting: (val: boolean) => void;
  setIsChatLoading: (val: boolean) => void;
  setFormType: (type: 'ITR-1' | 'ITR-2') => void;
  setMultiHouse: (val: boolean) => void;
  setForeignAssets: (val: boolean) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  addFilingHistory: (item: FilingHistoryItem) => boolean;
  clearFilingHistory: () => void;
  clearSession: () => void;
  purgeSession: () => void;
  setIncognito: (val: boolean) => void;
  setIsFloatingAIChatOpen: (val: boolean) => void;
  setBackgroundProcessing: (val: boolean) => void;
  setBackgroundStatusMessage: (msg: string) => void;
  setBackgroundProgress: (pct: number) => void;
  rawForm16Text?: string;
  setRawForm16Text: (text: string) => void;
  /** What the last Form 16 said, before any correction. In memory only, like the raw text. */
  form16Reading: MappedExtractionResult | null;
  setForm16Reading: (reading: MappedExtractionResult | null) => void;
  activeStep: number;
  setActiveStep: (step: number) => void;
  user: UserProfile | null;
  authMode: 'GUEST' | 'GOOGLE' | null;
  setUser: (user: UserProfile | null) => void;
  setAuthMode: (mode: 'GUEST' | 'GOOGLE' | null) => void;
  hydrateCloudWorkspace: (workspace: Record<string, any> | null, user: UserProfile) => void;
  startGuestWorkspace: () => void;
}

const emptyIncomeProfile: IncomeProfile = {
  grossSalary: 0,
  tdsDeducted: 0,
  basicSalary: 0,
  hraReceived: 0,
  standardDeduction: 75000,
  otherIncome: 0,
  employerName: '',
  employeeName: '',
  pan: '',
  pfContribution: 0,
  stcg: 0,
  ltcg: 0,
};

export const defaultIncomeProfile: IncomeProfile = isDev ? {
  grossSalary: 850000,
  tdsDeducted: 15000,
  basicSalary: 340000,
  hraReceived: 100000,
  standardDeduction: 75000, // standard default under AY 2026-27 rules
  otherIncome: 12000,
  employerName: 'Acme Corp Technologies',
  employeeName: 'Mohit Kumar',
  pan: 'MK*****32F',
  pfContribution: 40800,
  stcg: 0,
  ltcg: 0,
} : emptyIncomeProfile;

export const defaultConfirmedDeductions: ConfirmedDeductions = {
  '80C': 0,
  '80D': 0,
  'HRA exemption': 0,
  '80CCD(1B)': 0,
  '80CCD(2)': 0,
  '80DD': 0,
  '80U': 0,
  '80DDB': 0,
  '80E': 0,
  '80EEA': 0,
  '80GG': 0,
  '80TTA': 0,
  '80TTB': 0,
  '80G': 0,
  '80CCH': 0,
  'section24bLetOut': 0,
  section24b: 0,
  hraExemption: 0,
};

export const defaultChatHistory: ChatMessageItem[] = [
  {
    role: 'assistant',
    content: `Namaste! Welcome to **TaxSense: The ITR Filing Copilot**. 🇮🇳 
      
I am your interactive companion designed to help salaried individuals file their taxes easily for **Assessment Year 2026-27** (Financial Year 2025-26). 

We have upgraded our platform to route you through either **ITR-1 (Salaried Income)** or **ITR-2 (Capital Gains & Investments)** workflows depending on your financial portfolio.

Here is how you can use me:
1. **Interactive Calculators**: Adjust your salary, exemptions, and 80C/80D investments in the left panel to see real-time tax liabilities for both the **Old** and **New** tax regimes.
2. **Form 16 Extraction**: Upload a Form 16 text document using the 📎 paperclip below, or click one of the **Sample Form 16** buttons (e.g. ₹8.5L or ₹14.8L) in the header to read your salary figures!
3. **Portfolio Sync / Statement Upload**: Sync your broker data or upload stock transactions. The moment Capital Gains are detected, we'll automatically upgrade your session to **ITR-2**.
4. **Conversational Copilot**: Ask me questions about deductions, rent receipts, standard deductions, or request a step-by-step walkthrough of your tax liability.

I have preloaded a typical salaried profile to start. How can I help you save tax today?`
  }
];

export const demoTaxProfiles: TaxProfile[] = [
  {
    id: 'self',
    name: 'Mohit Kumar',
    relation: 'Self',
    pan: 'MK*****32F',
    incomeProfile: defaultIncomeProfile,
    confirmedDeductions: defaultConfirmedDeductions,
    uploadedFiles: defaultUploadedFiles
  },
  {
    id: 'spouse',
    name: 'Priya Sharma',
    relation: 'Spouse',
    pan: 'PS*****88A',
    incomeProfile: {
      grossSalary: 1250000,
      basicSalary: 500000,
      hraReceived: 180000,
      standardDeduction: 75000,
      otherIncome: 25000,
      employerName: 'Global Finance Corp',
      employeeName: 'Priya Sharma',
      pan: 'PS*****88A',
      pfContribution: 60000,
      tdsDeducted: 45000
    },
    confirmedDeductions: {
      ...defaultConfirmedDeductions,
      '80C': 150000,
      '80D': 25000,
      'HRA exemption': 120000
    },
    uploadedFiles: []
  },
  {
    id: 'parent',
    name: 'Rajesh Kumar',
    relation: 'Parent',
    pan: 'RK*****12P',
    incomeProfile: {
      grossSalary: 550000,
      basicSalary: 220000,
      hraReceived: 0,
      standardDeduction: 75000,
      otherIncome: 120000,
      employerName: 'Senior Citizen Pension & Interest',
      ageGroup: '60to79',
      employeeName: 'Rajesh Kumar',
      pan: 'RK*****12P',
      pfContribution: 0,
      tdsDeducted: 10000
    },
    confirmedDeductions: {
      ...defaultConfirmedDeductions,
      '80D': 50000,
      '80TTB': 50000
    },
    uploadedFiles: []
  }
];

// Production guests get a single, genuinely empty profile — no name, no PAN,
// no pre-filled family members. The richer cast above only appears locally
// or when explicitly requested via ?demo=true, so a real visitor never opens
// a "temporary, private" session and finds someone else's data in it.
export const emptyTaxProfiles: TaxProfile[] = [
  {
    id: 'self',
    name: '',
    relation: 'Self',
    pan: '',
    incomeProfile: defaultIncomeProfile,
    confirmedDeductions: defaultConfirmedDeductions,
    uploadedFiles: defaultUploadedFiles
  }
];

/** What a newly added person starts with: nothing filled in, also in development where the defaults are demo data. */
export const emptyProfileData = (): Pick<TaxProfile, 'incomeProfile' | 'confirmedDeductions' | 'uploadedFiles'> => ({
  incomeProfile: { ...emptyIncomeProfile },
  confirmedDeductions: { ...defaultConfirmedDeductions },
  uploadedFiles: [],
});

const defaultTaxProfiles: TaxProfile[] = isDev ? demoTaxProfiles : emptyTaxProfiles;

// The active person's figures live at the top level; copy them back before leaving that profile.
const withActiveProfileSaved = (state: TaxStoreState): TaxProfile[] =>
  state.taxProfiles.map((p) =>
    p.id === state.activeProfileId
      ? {
          ...p,
          incomeProfile: state.incomeProfile,
          confirmedDeductions: state.confirmedDeductions,
          uploadedFiles: state.uploadedFiles,
          chatHistory: state.chatHistory,
          formType: state.formType,
          multiHouse: state.multiHouse,
          foreignAssets: state.foreignAssets,
        }
      : p
  );

// ITR-1 cannot be used with a loss brought forward or to carry forward.
const leavesPropertyLoss = (income: IncomeProfile, deductions: ConfirmedDeductions): boolean => {
  const { recommendedRegime, oldRegime } = calculateTax(buildTaxData(income, deductions));
  return recommendedRegime === 'OLD' && oldRegime.propertyLossCarriedForward > 0;
};

const formTypeFor = (
  income: IncomeProfile,
  deductions: ConfirmedDeductions,
  multiHouse: boolean,
  foreignAssets: boolean
): 'ITR-1' | 'ITR-2' =>
  (income.stcg ?? 0) !== 0 || (income.ltcg ?? 0) !== 0 ||
  (income.broughtForwardStcl ?? 0) > 0 || (income.broughtForwardLtcl ?? 0) > 0 ||
  (income.broughtForwardPropertyLoss ?? 0) > 0 || income.grossSalary > 5000000 || multiHouse || foreignAssets ||
  leavesPropertyLoss(income, deductions)
    ? 'ITR-2'
    : 'ITR-1';

// The person's own figures, to show at the top level.
const openProfile = (profile: TaxProfile) => ({
  activeProfileId: profile.id,
  incomeProfile: profile.incomeProfile,
  confirmedDeductions: profile.confirmedDeductions,
  uploadedFiles: profile.uploadedFiles,
  chatHistory: profile.chatHistory ?? defaultChatHistory,
  // Profiles saved before this field existed, and new ones, get it from their figures.
  formType: profile.formType ?? formTypeFor(profile.incomeProfile, profile.confirmedDeductions, profile.multiHouse ?? false, profile.foreignAssets ?? false),
  multiHouse: profile.multiHouse ?? false,
  foreignAssets: profile.foreignAssets ?? false,
});

export const useTaxStore = create<TaxStoreState>()(
  persist(
    (set, get) => ({
      taxProfiles: defaultTaxProfiles,
      activeProfileId: 'self',

      switchProfile: (profileId) =>
        set((state) => {
          const taxProfiles = withActiveProfileSaved(state);
          const target = taxProfiles.find((p) => p.id === profileId);
          if (!target) return state;

          return {
            taxProfiles,
            ...openProfile(target),
            // Kept in memory only, so it is dropped rather than stored per person.
            rawForm16Text: profileId === state.activeProfileId ? state.rawForm16Text : '',
            form16Reading: profileId === state.activeProfileId ? state.form16Reading : null,
          };
        }),

      addTaxProfile: (newProfile) =>
        set((state) => ({
          taxProfiles: [...withActiveProfileSaved(state), newProfile],
          ...openProfile(newProfile),
          rawForm16Text: '',
          form16Reading: null,
        })),

      isPrivacyBlurred: false,
      togglePrivacyBlur: () => set((state) => ({ isPrivacyBlurred: !state.isPrivacyBlurred })),

      incomeProfile: defaultIncomeProfile,
      confirmedDeductions: defaultConfirmedDeductions,
      chatHistory: defaultChatHistory,
      currentStep: 'HOME',
      isExtracting: false,
      isChatLoading: false,
      formType: 'ITR-1',
      multiHouse: false,
      foreignAssets: false,
      theme: 'light',
      filingHistory: [],
      isBackgroundProcessing: false,
      backgroundStatusMessage: '',
      backgroundProgress: 0,
      uploadedFiles: defaultUploadedFiles,
      ingestionState: 'IDLE',
      incognito: typeof window !== 'undefined' ? sessionStorage.getItem('taxsense_incognito') === 'true' : false,
      isFloatingAIChatOpen: false,
      rawForm16Text: '',
      form16Reading: null,
      setRawForm16Text: (text) => set({ rawForm16Text: text }),
      setForm16Reading: (reading) => set({ form16Reading: reading }),
      activeStep: 2,
      setActiveStep: (step) => {
        const stepMap: Record<number, CurrentStep> = {
          2: 'LANDING',
          3: 'LANDING',
          4: 'CONFIRM_EXTRACTION',
          5: 'CHAT_QA',
          6: 'FINAL_EXPORT',
          10: 'FINAL_EXPORT',
          11: 'LANDING'
        };
        const currentStep = stepMap[step] || 'LANDING';
        set({ activeStep: step, currentStep });
      },
      user: null,
      authMode: null,
      setUser: (user) => set({ user }),
      setAuthMode: (mode) => {
        activePersistenceMode = mode;
        if (typeof window !== 'undefined' && mode !== 'GUEST') {
          sessionStorage.removeItem('taxsense_session_cache');
          localStorage.removeItem('taxsense_session_cache');
        }
        set({ authMode: mode });
      },
      startGuestWorkspace: () => {
        activePersistenceMode = 'GUEST';
        set((state) => ({
          authMode: 'GUEST',
          user: null,
          incomeProfile: state.authMode === 'GOOGLE' ? defaultIncomeProfile : state.incomeProfile,
          confirmedDeductions: state.authMode === 'GOOGLE' ? defaultConfirmedDeductions : state.confirmedDeductions,
          chatHistory: state.authMode === 'GOOGLE' ? defaultChatHistory : state.chatHistory,
          filingHistory: state.authMode === 'GOOGLE' ? [] : state.filingHistory,
          uploadedFiles: state.authMode === 'GOOGLE' ? [] : state.uploadedFiles,
          taxProfiles: state.authMode === 'GOOGLE' ? defaultTaxProfiles : state.taxProfiles,
          activeProfileId: state.authMode === 'GOOGLE' ? 'self' : state.activeProfileId,
          rawForm16Text: '',
          form16Reading: null,
        }));
      },
      hydrateCloudWorkspace: (workspace, user) => {
        activePersistenceMode = 'GOOGLE';
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem('taxsense_session_cache');
          localStorage.removeItem('taxsense_session_cache');
        }
        const data = workspace && typeof workspace === 'object' ? workspace : {};
        set({
          authMode: 'GOOGLE',
          user,
          incomeProfile: data.incomeProfile ? withLots({ ...defaultIncomeProfile, ...data.incomeProfile }) : { ...defaultIncomeProfile },
          confirmedDeductions: data.confirmedDeductions ? { ...defaultConfirmedDeductions, ...data.confirmedDeductions } : { ...defaultConfirmedDeductions },
          chatHistory: Array.isArray(data.chatHistory) && data.chatHistory.length > 0 ? data.chatHistory : defaultChatHistory,
          formType: data.formType === 'ITR-2' ? 'ITR-2' : 'ITR-1',
          multiHouse: Boolean(data.multiHouse),
          foreignAssets: Boolean(data.foreignAssets),
          filingHistory: Array.isArray(data.filingHistory) ? data.filingHistory : [],
          uploadedFiles: Array.isArray(data.uploadedFiles) ? data.uploadedFiles : [],
          taxProfiles: Array.isArray(data.taxProfiles) && data.taxProfiles.length > 0
            ? data.taxProfiles.map((p: any) => (p?.incomeProfile ? { ...p, incomeProfile: withLots(p.incomeProfile) } : p))
            : emptyTaxProfiles,
          activeProfileId: typeof data.activeProfileId === 'string' ? data.activeProfileId : 'self',
          rawForm16Text: '',
          form16Reading: null,
          ingestionState: 'IDLE',
          isBackgroundProcessing: false,
          backgroundProgress: 0,
          backgroundStatusMessage: '',
        });
      },

      setIncomeProfile: (profile) =>
        set((state) => {
          // Sanitize numerical inputs to ensure no negatives or NaN. Capital gains
          // keep their sign: a negative figure is a loss the engine sets off.
          const sanitizedProfile = { ...profile };
          for (const key in sanitizedProfile) {
            if (typeof sanitizedProfile[key as keyof typeof sanitizedProfile] === 'number') {
              const amount = Number(sanitizedProfile[key as keyof typeof sanitizedProfile]) || 0;
              sanitizedProfile[key as keyof typeof sanitizedProfile] = (key === 'stcg' || key === 'ltcg' ? amount : Math.max(0, amount)) as never;
            }
          }

          const updatedProfile = { ...state.incomeProfile, ...sanitizedProfile };
          return {
            incomeProfile: updatedProfile,
            formType: formTypeFor(updatedProfile, state.confirmedDeductions, state.multiHouse, state.foreignAssets),
          };
        }),

      setCapitalGainsSummary: (summary) =>
        // Routed through setIncomeProfile rather than a raw set() so the
        // existing ITR-2-when-capital-gains-present derivation above runs
        // for this path too, instead of a second, easily-drifting copy of
        // that rule living here.
        get().setIncomeProfile(
          summary
            ? { capitalGainsSummary: summary, stcg: summary.totalStcg, ltcg: summary.totalLtcg }
            : { capitalGainsSummary: undefined }
        ),

      updateDeduction: (key, value) =>
        set((state) => {
          // Validation caps
          let sanitizedValue = Math.max(0, Number(value) || 0);
          
          if (key === '80C') sanitizedValue = Math.min(sanitizedValue, 150000);
          if (key === '80D') sanitizedValue = Math.min(sanitizedValue, limit80D(state.incomeProfile.ageGroup));
          if (key === '80CCD(1B)') sanitizedValue = Math.min(sanitizedValue, 50000);
          if (key === '80TTA') sanitizedValue = Math.min(sanitizedValue, 10000);
          if (key === '80TTB') sanitizedValue = Math.min(sanitizedValue, 50000);
          if (key === 'section24b') sanitizedValue = Math.min(sanitizedValue, 200000);
          
          const updatedDeductions = { ...state.confirmedDeductions, [key]: sanitizedValue };
          // Keep HRA exemption fallback in sync if applicable
          if (key === 'HRA exemption') {
            updatedDeductions.hraExemption = sanitizedValue;
          } else if (key === 'hraExemption') {
            updatedDeductions['HRA exemption'] = sanitizedValue;
          }
          const formFor = (deductions: ConfirmedDeductions) =>
            formTypeFor(state.incomeProfile, deductions, state.multiHouse, state.foreignAssets);
          const formType = formFor(updatedDeductions);
          return {
            confirmedDeductions: updatedDeductions,
            // Only when this edit changes the form, so a manual choice is kept.
            ...(formType !== formFor(state.confirmedDeductions) ? { formType } : {}),
          };
        }),

      addChatMessage: (message, profileId) =>
        set((state) =>
          profileId === undefined || profileId === state.activeProfileId
            ? { chatHistory: [...(state.chatHistory || []), message] }
            : {
                taxProfiles: state.taxProfiles.map((p) =>
                  p.id === profileId ? { ...p, chatHistory: [...(p.chatHistory ?? []), message] } : p
                ),
              }
        ),

      setStep: (step) =>
        set({ currentStep: step }),

      setIsExtracting: (val) =>
        set({ isExtracting: val }),

      setIsChatLoading: (val) =>
        set({ isChatLoading: val }),

      setBackgroundProcessing: (val) =>
        set({ isBackgroundProcessing: val }),

      setBackgroundStatusMessage: (msg) =>
        set({ backgroundStatusMessage: msg }),

      setBackgroundProgress: (pct) =>
        set({ backgroundProgress: pct }),

      setIngestionState: (val) =>
        set({ ingestionState: val }),

      addUploadedFile: (file) =>
        set((state) => ({
          uploadedFiles: [file, ...(state.uploadedFiles || [])]
        })),

      removeUploadedFile: (id) =>
        set((state) => ({
          uploadedFiles: (state.uploadedFiles || []).filter((f) => f.id !== id)
        })),

      updateUploadedFile: (id, name) =>
        set((state) => ({
          uploadedFiles: (state.uploadedFiles || []).map((f) => f.id === id ? { ...f, name } : f)
        })),

      clearUploadedFiles: () =>
        set({ uploadedFiles: [], ingestionState: 'IDLE' }),

      setFormType: (type) =>
        set({ formType: type }),

      setMultiHouse: (val) =>
        set((state) => {
          return {
            multiHouse: val,
            formType: formTypeFor(state.incomeProfile, state.confirmedDeductions, val, state.foreignAssets),
          };
        }),

      setForeignAssets: (val) =>
        set((state) => {
          return {
            foreignAssets: val,
            formType: formTypeFor(state.incomeProfile, state.confirmedDeductions, state.multiHouse, val),
          };
        }),

      setTheme: (theme) =>
        set({ theme }),

      addFilingHistory: (item) => {
        if ((get().filingHistory || []).length >= MAX_FILING_HISTORY) {
          return false;
        }
        set((state) => ({
          filingHistory: [...(state.filingHistory || []), item],
        }));
        return true;
      },

      clearFilingHistory: () =>
        set({ filingHistory: [] }),
        
      setIncognito: (val) => {
        if (typeof window !== 'undefined') {
          if (val) {
            sessionStorage.setItem('taxsense_incognito', 'true');
            sessionStorage.removeItem('taxsense_session_cache');
            localStorage.removeItem('taxsense_session_cache');
          } else {
            sessionStorage.removeItem('taxsense_incognito');
          }
        }
        set({ incognito: val });
      },
      
      setIsFloatingAIChatOpen: (val) => {
        set({ isFloatingAIChatOpen: val });
      },
      
      purgeSession: () => {
        activePersistenceMode = null;
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem('taxsense_session_cache');
          localStorage.removeItem('taxsense_session_cache');
          sessionStorage.removeItem('taxsense_incognito');
          sessionStorage.removeItem('taxsense_last_active');
          for (const key of Object.keys(sessionStorage)) {
            if (key.startsWith('taxsense_filing_guide_progress')) sessionStorage.removeItem(key);
          }
        }
        set(() => ({
          incomeProfile: defaultIncomeProfile,
          confirmedDeductions: defaultConfirmedDeductions,
          chatHistory: defaultChatHistory,
          currentStep: 'HOME',
          activeStep: 2,
          isExtracting: false,
          isChatLoading: false,
          formType: 'ITR-1',
          multiHouse: false,
          foreignAssets: false,
          theme: 'light',
          filingHistory: [],
          uploadedFiles: [],
          ingestionState: 'IDLE',
          isBackgroundProcessing: false,
          backgroundProgress: 0,
          backgroundStatusMessage: '',
          incognito: false,
          isFloatingAIChatOpen: false,
          rawForm16Text: '',
          form16Reading: null,
          user: null,
          authMode: null,
          taxProfiles: defaultTaxProfiles,
          activeProfileId: 'self',
        }));
      },

      clearSession: () => {
        activePersistenceMode = null;
        // Clear from both sessionStorage and localStorage explicitly
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem('taxsense_session_cache');
          localStorage.removeItem('taxsense_session_cache');
          sessionStorage.removeItem('taxsense_last_active');
          sessionStorage.removeItem('taxsense_incognito');
        }
        set(() => ({
          incomeProfile: defaultIncomeProfile,
          confirmedDeductions: defaultConfirmedDeductions,
          chatHistory: defaultChatHistory,
          currentStep: 'HOME',
          activeStep: 2,
          isExtracting: false,
          isChatLoading: false,
          formType: 'ITR-1',
          multiHouse: false,
          foreignAssets: false,
          theme: 'light',
          filingHistory: [],
          uploadedFiles: [],
          ingestionState: 'IDLE',
          isBackgroundProcessing: false,
          backgroundProgress: 0,
          backgroundStatusMessage: '',
          incognito: false,
          isPrivacyBlurred: false,
          isFloatingAIChatOpen: false,
          rawForm16Text: '',
          form16Reading: null,
          user: null,
          authMode: null,
          taxProfiles: defaultTaxProfiles,
          activeProfileId: 'self',
        }));
      },
    }),
    {
      name: 'taxsense_session_cache',
      storage: createJSONStorage(() => sessionCacheStorage),
      version: 3,
      migrate: (persistedState: any, version: number) => {
        // v1 persisted rawForm16Text; v3 removes client-trusted user/authMode from storage.
        if (persistedState && typeof persistedState === 'object') {
          const { rawForm16Text: _dropped, user: _droppedUser, authMode: _droppedMode, ...rest } = persistedState;
          return version < 3 ? rest : persistedState;
        }
        return persistedState;
      },
      partialize: (state) => ({
        incomeProfile: state.incomeProfile,
        confirmedDeductions: state.confirmedDeductions,
        currentStep: state.currentStep,
        activeStep: state.activeStep,
        formType: state.formType,
        multiHouse: state.multiHouse,
        foreignAssets: state.foreignAssets,
        theme: state.theme,
        filingHistory: state.filingHistory,
        uploadedFiles: state.uploadedFiles,
        ingestionState: state.ingestionState,
        chatHistory: state.chatHistory,
        taxProfiles: state.taxProfiles,
        activeProfileId: state.activeProfileId,
      }),
    }
  )
);
