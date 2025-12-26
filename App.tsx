
import React, { useState, useCallback, useRef } from 'react';
import { 
  FolderOpen, 
  Play, 
  CheckCircle, 
  Loader2, 
  Files, 
  Clock, 
  Link,
  Check,
  FileSearch,
  Settings2,
  Zap,
  Target,
  FileText
} from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import { ProcessingLog, FolderStats, AppStatus, SUPPORTED_LANGUAGES, OCRResult, FileItem } from './types';
import { performStructuredOCR, generateSummary } from './services/geminiService';
import { generateStructuredDocx } from './services/docxService';

// Настройка PDF.js worker
pdfjs.GlobalWorkerOptions.workerSrc = `https://esm.sh/pdfjs-dist@4.10.38/build/pdf.worker.mjs`;

declare global {
  interface Window {
    showDirectoryPicker: (options?: any) => Promise<FileSystemDirectoryHandle>;
  }
}

const downloadBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const App: React.FC = () => {
  const [status, setStatus] = useState<AppStatus>(AppStatus.IDLE);
  const [logs, setLogs] = useState<ProcessingLog[]>([]);
  const [folders, setFolders] = useState<FolderStats[]>([]);
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [selectionMode, setSelectionMode] = useState<'modern' | 'legacy' | 'cloud'>('modern');
  const [cloudUrl, setCloudUrl] = useState<string>('');
  const [currentTask, setCurrentTask] = useState<string>('');
  const [progress, setProgress] = useState<{ current: number; total: number }>({ current: 0, total: 0 });
  const [targetLanguage, setTargetLanguage] = useState<string>('none');
  const [makeSummary, setMakeSummary] = useState<boolean>(true);
  const [ocrQuality, setOcrQuality] = useState<number>(2.5); // 1.5 to 4.0
  const [lastSummary, setLastSummary] = useState<string>('');
  
  const fileInputRef = useRef<HTMLInputElement>(null);

  const addLog = useCallback((message: string, type: ProcessingLog['type'] = 'info') => {
    setLogs(prev => [{
      id: Math.random().toString(36).substr(2, 9),
      timestamp: new Date(),
      message,
      type
    }, ...prev.slice(0, 99)]);
  }, []);

  const handleCloudInput = async () => {
    if (!cloudUrl) return;
    setSelectionMode('cloud');
    setStatus(AppStatus.SCANNING);
    addLog(`Запрос к облачному ресурсу: ${cloudUrl}`, 'info');
    
    setTimeout(() => {
      const mockFiles: FileItem[] = [
        { name: 'cloud_magazine_scan.pdf', selected: true, url: 'https://example.com/demo.pdf', isPdf: true },
        { name: 'cloud_page_01.jpg', selected: true, url: 'https://via.placeholder.com/800x1200?text=Magazine+Page+1' }
      ];
      setFolders([{
        path: `Cloud: ${cloudUrl}`,
        imageCount: mockFiles.length,
        status: 'pending',
        files: mockFiles
      }]);
      setStatus(AppStatus.IDLE);
      addLog("Облачный ресурс просканирован (Демо-режим)", 'success');
    }, 1500);
  };

  const selectDirectory = async () => {
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      setRootHandle(handle);
      setSelectionMode('modern');
      addLog(`Выбрана директория: ${handle.name}. Сканирование...`, 'info');
      
      const items: FileItem[] = [];
      const validRegex = /\.(jpe?g|png|webp|bmp|tiff?|pdf)$/i;
      
      // @ts-ignore
      for await (const entry of handle.values()) {
        if (entry.kind === 'file' && validRegex.test(entry.name)) {
          const isPdf = entry.name.toLowerCase().endsWith('.pdf');
          items.push({ 
            name: entry.name, 
            selected: true, 
            handle: entry as FileSystemFileHandle, 
            isPdf 
          });
        }
      }
      
      setFolders([{
        path: handle.name,
        imageCount: items.length,
        status: 'pending',
        files: items
      }]);
      addLog(`Найдено файлов: ${items.length}`, 'success');
    } catch (err: any) {
      if (err.name === 'AbortError') return;
      if (fileInputRef.current) fileInputRef.current.click();
    }
  };

  const handleLegacyFiles = (files: FileList) => {
    const groups: Record<string, FileItem[]> = {};
    const validRegex = /\.(jpe?g|png|webp|bmp|tiff?|pdf)$/i;
    
    Array.from(files).forEach(file => {
      if (validRegex.test(file.name)) {
        const pathParts = file.webkitRelativePath.split('/');
        pathParts.pop(); 
        const folderPath = pathParts.join('/') || 'Корень';
        if (!groups[folderPath]) groups[folderPath] = [];
        const isPdf = file.name.toLowerCase().endsWith('.pdf');
        groups[folderPath].push({ name: file.name, selected: true, file, isPdf });
      }
    });

    setFolders(Object.entries(groups).map(([path, files]) => ({
      path, imageCount: files.length, status: 'pending', files
    })));
    setSelectionMode('legacy');
    addLog(`Загружено файлов: ${Object.keys(groups).length}`, 'success');
  };

  const toggleFileSelection = useCallback((folderIdx: number, fileIdx: number) => {
    setFolders(prev => {
      const next = [...prev];
      const folder = { ...next[folderIdx] };
      if (!folder.files) return prev;
      const files = [...folder.files];
      files[fileIdx] = { ...files[fileIdx], selected: !files[fileIdx].selected };
      folder.files = files;
      folder.imageCount = files.filter(f => f.selected).length;
      next[folderIdx] = folder;
      return next;
    });
  }, []);

  const renderPdfPageToImage = async (pdf: any, pageNum: number, scale: number): Promise<{ base64: string, mimeType: string }> => {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale }); 
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    canvas.height = viewport.height;
    canvas.width = viewport.width;
    await page.render({ canvasContext: context, viewport }).promise;
    const base64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
    canvas.width = 0;
    canvas.height = 0;
    return { base64, mimeType: 'image/jpeg' };
  };

  const processSingleFolder = async (folderIdx: number) => {
    const folder = folders[folderIdx];
    const selectedFiles = folder.files?.filter(f => f.selected) || [];
    if (selectedFiles.length === 0) return;

    addLog(`Запуск обработки: ${folder.path}`, 'info');
    selectedFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    
    const finalResults: OCRResult[] = [];
    const processingQueue: { name: string, data: { base64: string, mime: string }, originalIndex: number }[] = [];

    for (let i = 0; i < selectedFiles.length; i++) {
      const item = selectedFiles[i];
      try {
        let fileObj: File;
        if (item.handle) fileObj = await item.handle.getFile();
        else if (item.file) fileObj = item.file;
        else if (item.url) {
          const resp = await fetch(item.url);
          fileObj = new File([await resp.blob()], item.name);
        } else continue;

        if (item.isPdf) {
          addLog(`Чтение PDF: ${item.name}`, 'info');
          const arrayBuffer = await fileObj.arrayBuffer();
          const data = new Uint8Array(arrayBuffer.slice(0)); 
          const pdf = await pdfjs.getDocument({ data }).promise;
          for (let p = 1; p <= pdf.numPages; p++) {
            setCurrentTask(`Рендеринг (${p}/${pdf.numPages}): ${item.name}`);
            const img = await renderPdfPageToImage(pdf, p, ocrQuality);
            processingQueue.push({ 
              name: `${item.name} (P${p})`, 
              data: { base64: img.base64, mime: img.mimeType },
              originalIndex: i * 1000 + p
            });
          }
          await pdf.destroy();
        } else {
          const reader = new FileReader();
          const base64 = await new Promise<string>((res) => {
            reader.onload = () => res((reader.result as string).split(',')[1]);
            reader.readAsDataURL(fileObj);
          });
          processingQueue.push({ 
            name: item.name, 
            data: { base64, mime: fileObj.type || 'image/jpeg' },
            originalIndex: i * 1000
          });
        }
      } catch (e: any) {
        addLog(`Ошибка чтения ${item.name}: ${e.message}`, 'error');
      }
    }

    if (processingQueue.length === 0) return;
    setProgress({ current: 0, total: processingQueue.length });

    for (let i = 0; i < processingQueue.length; i++) {
      const task = processingQueue[i];
      try {
        setCurrentTask(`ИИ OCR (${i+1}/${processingQueue.length}): ${task.name}`);
        const structuredData = await performStructuredOCR(task.data.base64, task.data.mime, targetLanguage);
        let inferredOrder = task.originalIndex; 
        if (structuredData.pageNumber) {
          const num = parseInt(structuredData.pageNumber.toString().replace(/\D/g, ''));
          if (!isNaN(num)) inferredOrder = num;
        }
        finalResults.push({
          structuredData,
          fileName: task.name,
          originalImageBase64: task.data.base64,
          inferredPageOrder: inferredOrder
        });
        setProgress(prev => ({ ...prev, current: i + 1 }));
      } catch (err: any) {
        addLog(`Ошибка ИИ (${task.name}): ${err.message}`, 'error');
      }
    }

    if (finalResults.length === 0) return;
    finalResults.sort((a, b) => a.inferredPageOrder - b.inferredPageOrder);

    // НОВАЯ ЛОГИКА: Генерация Саммари ПЕРЕД созданием DOCX
    let summaryText = "";
    if (makeSummary) {
      try {
        addLog("Генерация Саммари (AI)...", "info");
        setCurrentTask("Генерация Саммари...");
        const fullText = finalResults.map(r => r.structuredData.blocks.map(b => b.content).join(" ")).join("\n");
        summaryText = await generateSummary(fullText, targetLanguage);
        setLastSummary(summaryText);
        addLog("Саммари успешно создано.", "success");
      } catch (err: any) {
        addLog(`Ошибка генерации саммари: ${err.message}`, 'error');
      }
    }

    addLog("Формирование документа...", "info");
    const docxBlob = await generateStructuredDocx(folder.path.split('/').pop() || 'Result', finalResults, summaryText);
    const resultFileName = `${folder.path.replace(/[^a-z0-9]/gi, '_')}_OCR.docx`;

    // Сохранение DOCX
    if (selectionMode === 'modern' && rootHandle) {
      try {
        const parts = folder.path.split('/');
        let handle = rootHandle;
        if (parts[0] === rootHandle.name) parts.shift();
        for (const p of parts) handle = await handle.getDirectoryHandle(p);
        const fileH = await handle.getFileHandle(resultFileName, { create: true });
        const wr = await (fileH as any).createWritable();
        await wr.write(docxBlob);
        await wr.close();
        addLog(`DOCX сохранен: ${resultFileName}`, 'success');

        if (summaryText) {
          const sumH = await handle.getFileHandle(`Summary_${resultFileName}.txt`, { create: true });
          const sumWr = await (sumH as any).createWritable();
          await sumWr.write(new Blob([summaryText], { type: 'text/plain' }));
          await sumWr.close();
          addLog("Саммари (TXT) сохранено.", "success");
        }
      } catch (e) {
        downloadBlob(docxBlob, resultFileName);
        if (summaryText) downloadBlob(new Blob([summaryText], { type: 'text/plain' }), `Summary_${resultFileName}.txt`);
      }
    } else {
      downloadBlob(docxBlob, resultFileName);
      if (summaryText) downloadBlob(new Blob([summaryText], { type: 'text/plain' }), `Summary_${resultFileName.replace('.docx', '.txt')}`);
    }
  };

  const runAll = async () => {
    setStatus(AppStatus.PROCESSING);
    setLastSummary('');
    for (let i = 0; i < folders.length; i++) {
      const updated = [...folders];
      updated[i].status = 'processing';
      setFolders(updated);
      try {
        await processSingleFolder(i);
        updated[i].status = 'completed';
      } catch (e: any) {
        updated[i].status = 'error';
        updated[i].error = e.message;
        addLog(`Сбой папки: ${e.message}`, 'error');
      }
      setFolders([...updated]);
    }
    setStatus(AppStatus.COMPLETED);
    addLog("Все задачи выполнены.", 'success');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] font-sans text-slate-800">
      <input type="file" ref={fileInputRef} style={{ display: 'none' }} {...{ webkitdirectory: "", directory: "" } as any} onChange={(e) => e.target.files && handleLegacyFiles(e.target.files)} />

      <header className="bg-white border-b px-8 py-5 flex items-center justify-between sticky top-0 z-40 shadow-sm">
        <div className="flex items-center gap-5">
          <div className="bg-indigo-600 p-2.5 rounded-2xl shadow-lg shadow-indigo-100">
            <FileSearch className="text-white w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900 leading-none tracking-tight">Journal <span className="text-indigo-600 underline decoration-indigo-200 underline-offset-4">OCR Pro</span></h1>
            <p className="text-[9px] text-slate-400 font-bold uppercase tracking-[0.2em] mt-1.5 flex items-center gap-2">
              <Zap className="w-2 h-2 text-amber-500 fill-amber-500" />
              Engine: Gemini 3 Pro Vision • PDF Engine Fixed
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="bg-slate-50 border border-slate-100 rounded-2xl px-5 py-2.5 flex items-center gap-6">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1">
                  <Target className="w-3 h-3" /> Точность OCR
                </span>
                <span className="text-[9px] font-black text-indigo-600 bg-indigo-50 px-1.5 rounded">{ocrQuality.toFixed(1)}x</span>
              </div>
              <input 
                type="range" min="1.0" max="4.0" step="0.5" 
                value={ocrQuality} onChange={(e) => setOcrQuality(parseFloat(e.target.value))} 
                className="w-32 h-1 bg-indigo-100 rounded-lg appearance-none cursor-pointer accent-indigo-600"
              />
            </div>

            <div className="h-8 w-px bg-slate-200" />

            <div className="flex flex-col">
              <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Язык вывода</label>
              <select value={targetLanguage} onChange={(e) => setTargetLanguage(e.target.value)} className="bg-transparent text-[11px] font-black text-indigo-600 outline-none cursor-pointer">
                {SUPPORTED_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
              </select>
            </div>
          </div>

          <button onClick={selectDirectory} className="flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-200 hover:border-indigo-400 rounded-2xl transition-all text-xs font-black shadow-sm group">
            <FolderOpen className="w-4 h-4 text-indigo-600 group-hover:scale-110 transition-transform" />
            Выбор папки
          </button>
          
          <button onClick={runAll} disabled={folders.length === 0 || status === AppStatus.PROCESSING} className="flex items-center gap-3 px-8 py-2.5 bg-indigo-600 text-white hover:bg-indigo-700 rounded-2xl transition-all text-xs font-black shadow-xl shadow-indigo-200 disabled:opacity-50">
            {status === AppStatus.PROCESSING ? <Loader2 className="w-5 h-5 animate-spin" /> : <Play className="w-5 h-5 fill-current" />}
            Запуск
          </button>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-4 gap-8 p-8 max-w-[1920px] mx-auto w-full overflow-hidden">
        <div className="lg:col-span-1 flex flex-col gap-6 h-full overflow-hidden">
          <div className="bg-white p-6 rounded-3xl shadow-sm border border-slate-200 shrink-0">
            <h3 className="text-[10px] font-black uppercase text-slate-400 mb-4 flex items-center gap-2 tracking-widest">
              <Settings2 className="w-4 h-4 text-indigo-500" /> Конфигурация
            </h3>
            <div className="space-y-4">
               <div className="flex items-center justify-between p-3 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-[11px] font-bold text-slate-600">Включать Саммари</span>
                <input type="checkbox" checked={makeSummary} onChange={e => setMakeSummary(e.target.checked)} className="w-4 h-4 accent-indigo-600" />
               </div>
            </div>
          </div>

          <div className="bg-slate-900 rounded-3xl shadow-2xl overflow-hidden flex flex-col flex-1 min-h-0">
            <div className="px-6 py-5 border-b border-white/5 bg-white/5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Clock className="w-4 h-4 text-indigo-400" />
                <h2 className="font-black text-white text-[10px] uppercase tracking-[0.2em]">История</h2>
              </div>
              <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-3 font-mono text-[9px]">
              {logs.length === 0 ? <p className="text-slate-700 text-center mt-10 italic">Готов...</p> : logs.map(log => (
                <div key={log.id} className={`flex gap-3 pb-2 border-b border-white/5 leading-relaxed ${log.type === 'error' ? 'text-rose-400' : log.type === 'success' ? 'text-emerald-400' : log.type === 'warning' ? 'text-amber-400' : 'text-slate-400'}`}>
                  <span className="opacity-40 shrink-0">{log.timestamp.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', second:'2-digit'})}</span>
                  <span className="break-all">{log.message}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-3 flex flex-col gap-6 overflow-hidden">
          <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden flex flex-col flex-1 min-h-0">
            <div className="px-8 py-6 border-b bg-slate-50/30 flex justify-between items-center">
              <div className="flex gap-8">
                <h2 className="font-black text-slate-900 flex items-center gap-3 text-sm uppercase tracking-wider border-b-2 border-indigo-600 pb-1">
                  <Files className="w-5 h-5 text-indigo-600" />
                  Рабочая папка
                </h2>
                {lastSummary && (
                  <h2 className="font-black text-slate-400 flex items-center gap-3 text-sm uppercase tracking-wider hover:text-indigo-500 cursor-pointer transition-colors" 
                      onClick={() => alert("Полный текст Саммари доступен в DOCX и TXT файлах.")}>
                    <FileText className="w-5 h-5" />
                    Последнее Саммари
                  </h2>
                )}
              </div>
              {status === AppStatus.PROCESSING && (
                <div className="flex flex-col items-end">
                  <div className="text-[9px] font-black text-indigo-600 animate-pulse tracking-tight mb-2 uppercase">{currentTask}</div>
                  <div className="w-48 h-1.5 bg-indigo-100 rounded-full overflow-hidden shadow-inner">
                    <div className="h-full bg-indigo-600 transition-all duration-300 shadow-[0_0_10px_rgba(79,70,229,0.5)]" style={{ width: `${(progress.current/progress.total)*100}%` }} />
                  </div>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-8 space-y-6">
              {folders.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-200 gap-6 opacity-60">
                  <div className="p-8 bg-slate-50 rounded-full border-4 border-white shadow-inner">
                    <FolderOpen className="w-20 h-20 stroke-[1]" />
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-black text-slate-400 uppercase tracking-widest">Выберите папку</p>
                  </div>
                </div>
              ) : (
                folders.map((folder, fIdx) => (
                  <div key={fIdx} className={`bg-white rounded-3xl border-2 transition-all ${folder.status === 'processing' ? 'border-indigo-500 shadow-xl' : 'border-slate-100'}`}>
                    <div className="p-6 flex items-center justify-between border-b border-slate-100">
                      <div className="flex items-center gap-5">
                        <div className={`p-3 rounded-2xl ${folder.status === 'completed' ? 'bg-emerald-500 text-white' : folder.status === 'processing' ? 'bg-indigo-600 text-white shadow-indigo-200 shadow-lg' : 'bg-white text-slate-400 border border-slate-200'}`}>
                          {folder.status === 'completed' ? <CheckCircle className="w-5 h-5" /> : folder.status === 'processing' ? <Loader2 className="w-5 h-5 animate-spin" /> : <FolderOpen className="w-5 h-5" />}
                        </div>
                        <div>
                          <p className="font-black text-slate-900 text-sm tracking-tight">{folder.path}</p>
                          <p className="text-[9px] text-slate-400 font-black uppercase tracking-widest mt-1">{folder.imageCount} файлов</p>
                        </div>
                      </div>
                      <span className={`text-[9px] font-black uppercase px-3 py-1 rounded-full ${folder.status === 'completed' ? 'bg-emerald-50 text-emerald-600' : folder.status === 'processing' ? 'bg-indigo-50 text-indigo-600' : 'bg-slate-50 text-slate-400'}`}>
                        {folder.status}
                      </span>
                    </div>
                    
                    <div className="p-6 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                      {folder.files?.map((file, fileIdx) => (
                        <div 
                          key={fileIdx} 
                          onClick={() => toggleFileSelection(fIdx, fileIdx)}
                          className={`p-3.5 rounded-2xl border-2 flex items-center gap-3 cursor-pointer transition-all duration-200 ${file.selected ? 'bg-indigo-600 text-white border-indigo-700 shadow-md' : 'bg-slate-50 text-slate-500 border-transparent hover:border-slate-200'}`}
                        >
                          <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${file.selected ? 'bg-white border-white' : 'bg-white border-slate-200'}`}>
                            {file.selected && <Check className="w-3 h-3 text-indigo-600 stroke-[4]" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <span className="text-[10px] font-black truncate block leading-none">{file.name}</span>
                            {file.isPdf && <span className={`text-[8px] font-black uppercase mt-1 px-1.5 py-0.5 rounded inline-block ${file.selected ? 'bg-white/20' : 'bg-indigo-50 text-indigo-600'}`}>PDF</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}

              {lastSummary && (
                <div className="bg-indigo-50/50 border-2 border-indigo-100 rounded-3xl p-8 mt-4">
                  <h3 className="text-indigo-900 font-black uppercase tracking-widest text-[11px] mb-4 flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-500" /> Саммари последнего документа
                  </h3>
                  <div className="bg-white p-6 rounded-2xl border border-indigo-100 text-slate-700 text-xs leading-relaxed whitespace-pre-wrap max-h-96 overflow-y-auto font-medium">
                    {lastSummary}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="bg-white border-t px-8 py-4 flex items-center justify-between text-[9px] text-slate-400 font-black uppercase tracking-[0.2em]">
        <div className="flex items-center gap-8">
          <div className="flex items-center gap-2">
            <div className={`w-1.5 h-1.5 rounded-full ${status !== AppStatus.IDLE ? 'bg-indigo-500 animate-pulse' : 'bg-slate-300'}`} />
            Status: {status}
          </div>
        </div>
        <div className="flex items-center gap-4">
          <span>Journal OCR Engine v3.3</span>
          <span className="text-slate-200">|</span>
          <span>© 2025</span>
        </div>
      </footer>
    </div>
  );
};

export default App;
