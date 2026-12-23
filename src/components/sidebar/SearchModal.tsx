import React, { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Search, LayoutDashboard, Award, ListTodo, FileUp, BrainCircuit, History, Settings, CornerDownLeft } from 'lucide-react';
import { useSidebarStore } from './useSidebarStore';
import { useDialog } from '../../hooks/useDialog';

interface SearchModalProps {
  activeStep: number;
  setActiveStep: (step: number) => void;
  setIsSettingsOpen: (open: boolean) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  activeStep,
  setActiveStep,
  setIsSettingsOpen
}) => {
  const isOpen = useSidebarStore((state) => state.isSearchOpen);
  const setSearchOpen = useSidebarStore((state) => state.setSearchOpen);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const handleClose = useCallback(() => setSearchOpen(false), [setSearchOpen]);
  const dialogRef = useDialog(isOpen, handleClose);

  const searchItems = [
    { label: 'Dashboard', stepNum: 11, icon: LayoutDashboard, category: 'Main' },
    { label: 'Optimize Regime', stepNum: 5, icon: Award, category: 'Main' },
    { label: 'Tax Return filing', stepNum: 6, icon: ListTodo, category: 'Main' },
    { label: 'Document Vault', stepNum: 3, icon: FileUp, category: 'Tools' },
    { label: 'AI Diagnosis Analysis', stepNum: 4, icon: BrainCircuit, category: 'Tools' },
    { label: 'History & Archives', stepNum: 10, icon: History, category: 'Tools' },
    { label: 'Settings & Sandbox Configuration', stepNum: 99, icon: Settings, category: 'System' }
  ];

  const filteredItems = searchItems.filter(item => 
    item.label.toLowerCase().includes(query.toLowerCase()) || 
    item.category.toLowerCase().includes(query.toLowerCase())
  );

  // Key event listeners for arrow keys and Enter while open (Escape is handled by useDialog)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (prev + 1) % Math.max(1, filteredItems.length));
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => (prev - 1 + Math.max(1, filteredItems.length)) % Math.max(1, filteredItems.length));
      }

      if (e.key === 'Enter' && inputRef.current !== null && e.target === inputRef.current) {
        e.preventDefault();
        if (filteredItems[selectedIndex]) {
          handleSelect(filteredItems[selectedIndex]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, filteredItems, selectedIndex]);

  // Reset selected index on query change
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Reset query when opened (focus is moved by useDialog)
  useEffect(() => {
    if (isOpen) {
      setQuery('');
    }
  }, [isOpen]);

  const handleSelect = (item: typeof searchItems[0]) => {
    if (item.stepNum === 99) {
      setIsSettingsOpen(true);
    } else {
      setActiveStep(item.stepNum);
    }
    setSearchOpen(false);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop Blur Overlay */}
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSearchOpen(false)}
            className="fixed inset-0 bg-[#060A10]/75 backdrop-blur-md"
          />

          {/* Modal Container */}
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="search-modal-title"
            initial={{ opacity: 0, scale: 0.95, y: -20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -20 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            className="bg-slate-900 border border-white/[0.08] w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl relative z-10 flex flex-col max-h-[350px] font-sans"
          >
            <h2 id="search-modal-title" className="sr-only">
              Search pages, commands, or settings
            </h2>
            {/* Input Row */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.04]">
              <Search className="w-4 h-4 text-slate-500 shrink-0" />
              <input
                aria-label="Search pages, commands, or settings"
                ref={inputRef}
                type="text"
                placeholder="Search pages, commands, or settings..."
                value={query}
                onChange={e => setQuery(e.target.value)}
                className="bg-transparent border-none outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md text-white text-xs w-full placeholder-slate-500 font-sans"
              />
              <span className="text-[9px] bg-white/5 border border-white/[0.04] text-slate-400 px-1.5 py-0.5 rounded font-mono select-none">ESC</span>
            </div>

            {/* Items List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {filteredItems.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500 font-medium">No results found for "{query}"</div>
              ) : (
                filteredItems.map((item, idx) => {
                  const Icon = item.icon;
                  const isSelected = idx === selectedIndex;
                  return (
                    <div
                      key={item.label}
                      onClick={() => handleSelect(item)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs cursor-pointer transition-all duration-150 ${
                        isSelected 
                          ? 'bg-blue-600/10 text-white border border-blue-500/20 shadow-[0_0_12px_rgba(37,99,235,0.08)]' 
                          : 'text-slate-400 border border-transparent hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-blue-400' : 'text-slate-500'}`} />
                        <span className="truncate font-semibold">{item.label}</span>
                        <span className={`text-[8.5px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded-md ${
                          isSelected ? 'bg-blue-500/10 text-blue-300' : 'bg-white/5 text-slate-500'
                        }`}>{item.category}</span>
                      </div>
                      
                      {isSelected && (
                        <div className="flex items-center gap-1.5 text-[8.5px] text-blue-400 font-mono">
                          <span>Navigate</span>
                          <CornerDownLeft className="w-3 h-3" />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
