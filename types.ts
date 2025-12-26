
export interface ProcessingLog {
  id: string;
  timestamp: Date;
  message: string;
  type: 'info' | 'success' | 'error' | 'warning';
}

export interface FileItem {
  name: string;
  selected: boolean;
  handle?: FileSystemFileHandle;
  file?: File;
  url?: string;
  isPdf?: boolean;
}

export interface FolderStats {
  path: string;
  imageCount: number;
  status: 'pending' | 'processing' | 'completed' | 'error';
  error?: string;
  files?: FileItem[];
}

export type PageBlockType = 'heading' | 'author' | 'text' | 'image_placeholder' | 'toc_entry' | 'page_number';

export interface PageBlock {
  type: PageBlockType;
  content: string;
}

export interface StructuredPage {
  pageType: 'toc' | 'article' | 'other';
  blocks: PageBlock[];
  pageNumber?: string | number; // Номер страницы, определенный ИИ
}

export interface OCRResult {
  structuredData: StructuredPage;
  fileName: string;
  originalImageBase64: string;
  inferredPageOrder: number; // Для сортировки
}

export enum AppStatus {
  IDLE = 'IDLE',
  SCANNING = 'SCANNING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED'
}

export const SUPPORTED_LANGUAGES = [
  { code: 'none', name: 'Без перевода (оригинал)' },
  { code: 'ru', name: 'Русский' },
  { code: 'en', name: 'Английский' },
  { code: 'de', name: 'Немецкий' },
  { code: 'zh', name: 'Китайский' },
  { code: 'fr', name: 'Французский' }
];
