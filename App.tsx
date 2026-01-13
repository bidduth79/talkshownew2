
import React, { useState, useEffect, useRef } from 'react';
import Header from './components/Header';
import AudioInput, { AudioInputHandle } from './components/AudioInput';
import AudioInfoDisplay from './components/AudioInfoDisplay';
import ProgressBar from './components/ProgressBar';
import HistoryLog from './components/HistoryLog';
import OutputPanel, { OutputPanelHandle } from './components/OutputPanel';
import ReportPanel from './components/ReportPanel';
import Footer from './components/Footer';
import { AudioInfo, Spotlight, HistoryItem, TranscriptionPart, ReportData, ReportHistoryItem } from './types';
import { playBeep, sliceAudioBlob, calculateChunks } from './services/audioService';
import { transcribeAudio } from './services/geminiService';
import { useTheme } from './hooks/useTheme';
import { 
  subscribeToHistory, 
  addHistoryItemToFirebase, 
  deleteHistoryItemFromFirebase,
  subscribeToSpotlights,
  saveSpotlightsToFirebase,
  subscribeToReportHistory,
  addReportHistoryToFirebase,
  deleteReportHistoryFromFirebase
} from './services/firebaseService';

const App: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const isDarkMode = theme === 'dark';

  const [language, setLanguage] = useState<'bn' | 'en'>('bn');
  const [beepEnabled, setBeepEnabled] = useState(true);
  const [showNotification, setShowNotification] = useState<{msg: string, isError: boolean} | null>(null);

  const [audioInfo, setAudioInfo] = useState<AudioInfo | null>(null);
  const [progress, setProgress] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  
  const [spotlights, setSpotlights] = useState<Spotlight[]>(() => {
    try {
      const saved = localStorage.getItem('spotlights');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [reportHistory, setReportHistory] = useState<ReportHistoryItem[]>([]);
  const [currentOutput, setCurrentOutput] = useState<TranscriptionPart[]>([]);
  const [activeView, setActiveView] = useState<'report' | 'summary' | null>(null);
  const [currentReport, setCurrentReport] = useState<ReportData | null>(null);

  const [showGlobalTop, setShowGlobalTop] = useState(false);
  const [showGlobalBottom, setShowGlobalBottom] = useState(false);
  
  const audioRef = useRef<HTMLAudioElement>(null);
  const abortRef = useRef(false);
  const audioInputRef = useRef<AudioInputHandle>(null);
  const outputPanelRef = useRef<OutputPanelHandle>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem('spotlights', JSON.stringify(spotlights));
    if (spotlights.length > 0) {
        saveSpotlightsToFirebase(spotlights);
    }
  }, [spotlights]);

  useEffect(() => {
    const unsubscribeHistory = subscribeToHistory((data) => {
        if (data) setHistory(data);
    });
    const unsubscribeReports = subscribeToReportHistory((data) => {
        if (data) setReportHistory(data);
    });
    const unsubscribeSpotlights = subscribeToSpotlights((data) => {
        if (data && data.length > 0) setSpotlights(data);
    });
    return () => {
        unsubscribeHistory(); 
        unsubscribeReports();
        unsubscribeSpotlights();
    };
  }, []);

  const notify = (msg: string, isError: boolean = false) => {
    setShowNotification({ msg, isError });
    playBeep(beepEnabled);
    setTimeout(() => setShowNotification(null), 2500);
  };

  const handleAudioUpload = (info: AudioInfo) => {
    setAudioInfo(info);
    setCurrentOutput([]);
    setActiveView(null);
    setCurrentReport(null);
    setProgress(0);
    startAutoTranscription(info);
  };

  const startAutoTranscription = async (info: AudioInfo) => {
    if (isProcessing) return;
    abortRef.current = false;
    setIsProcessing(true);
    setProgress(1);
    
    try {
      const targetChunkSize = 25 * 1024 * 1024;
      const numChunks = calculateChunks(info.blob.size, targetChunkSize);
      const allParts: TranscriptionPart[] = [];
      
      for (let i = 0; i < numChunks; i++) {
        if (abortRef.current) break;
        const startPct = (i / numChunks) * 100;
        const endPct = ((i + 1) / numChunks) * 100;
        const chunkStartTime = info.duration * (startPct / 100);
        const chunkBlob = await sliceAudioBlob(info.blob, startPct, endPct);
        
        const reader = new FileReader();
        const base64String: string = await new Promise((resolve) => {
          reader.onload = () => resolve((reader.result as string).split(',')[1]);
          reader.readAsDataURL(chunkBlob);
        });

        const result = await transcribeAudio(
          base64String, 
          info.type, 
          spotlights.map(s => s.text), 
          `Part ${i + 1}`,
          chunkStartTime 
        );

        allParts.push(...result.transcription);
        setCurrentOutput([...allParts]);
        setProgress(Math.floor(((i + 1) / numChunks) * 100));
      }

      if (!abortRef.current) {
        const newItem: HistoryItem = {
            id: Date.now().toString(),
            timestamp: new Date().toLocaleString(),
            fileName: info.name,
            output: allParts
        };
        addHistoryItemToFirebase(newItem);
        notify(language === 'bn' ? "ট্রান্সক্রিপশন সম্পন্ন!" : "Transcription Complete!");
      }
    } catch (error) {
      notify(language === 'bn' ? "ত্রুটি হয়েছে" : "Error occurred", true);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className={`min-h-screen ${isDarkMode ? 'dark bg-slate-950' : (theme === 'office' ? 'office-mode' : 'bg-[#0f0518]')}`}>
      {showNotification && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-[100]">
           <div className={`glass-card px-5 py-2.5 rounded-full border ${showNotification.isError ? 'border-red-500 bg-red-500/10' : 'border-blue-500 bg-blue-500/10'}`}>
              <span className="text-xs font-bold text-white">{showNotification.msg}</span>
           </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto p-4 md:p-8">
        <Header 
            theme={theme}
            toggleTheme={toggleTheme}
            language={language} 
            setLanguage={setLanguage} 
            beepEnabled={beepEnabled} 
            setBeepEnabled={setBeepEnabled} 
        />
        
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 mt-10">
          <div className="flex flex-col gap-8">
            <AudioInput 
                ref={audioInputRef}
                onUpload={handleAudioUpload} 
                language={language} 
                isProcessing={isProcessing} 
            />
            {audioInfo && (
              <>
                <AudioInfoDisplay 
                  info={audioInfo} 
                  audioRef={audioRef} 
                  onDelete={() => setAudioInfo(null)} 
                  language={language} 
                  isProcessing={isProcessing}
                  isDarkMode={isDarkMode}
                  onToggleProcess={() => (abortRef.current = true)}
                  hasCompleted={progress === 100}
                />
                <ProgressBar 
                  progress={progress} 
                  isVisible={isProcessing || progress === 100} 
                  language={language} 
                  startTime={null}
                  finalDuration={null}
                />
              </>
            )}
            <HistoryLog 
              history={history} 
              onDelete={deleteHistoryItemFromFirebase}
              onLoad={(item) => setCurrentOutput(item.output)} 
              language={language} 
              variant="card"
            />
          </div>

          <div className="flex flex-col gap-8">
            <OutputPanel 
              ref={outputPanelRef}
              output={currentOutput} 
              onViewToggle={(view) => setActiveView(view)} 
              spotlights={spotlights} 
              setSpotlights={setSpotlights} 
              language={language} 
              onDelete={() => setCurrentOutput([])} 
              isDarkMode={isDarkMode} 
              audioRef={audioRef}
              onNotify={notify}
            />
            {activeView && currentReport && (
              <ReportPanel 
                report={currentReport} 
                onDelete={() => setActiveView(null)} 
                language={language} 
                isDarkMode={isDarkMode} 
                viewType={activeView}
                history={reportHistory} 
                onDeleteHistory={deleteReportHistoryFromFirebase}
                onLoad={(item) => setCurrentReport(item.reportData)}
              />
            )}
          </div>
        </div>
        <Footer language={language} />
      </div>
    </div>
  );
};

export default App;
