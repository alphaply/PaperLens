// XPCOM and privileged globals injected by Zotero's bootstrap sandbox.
declare const Zotero: any;
declare const Services: any;
declare const Components: any;
declare const ChromeUtils: { importESModule(url: string): any };
declare const IOUtils: {
  writeUTF8(path: string, content: string, options?: { tmpPath: string }): Promise<unknown>;
  getChildren?(path: string): Promise<string[]>;
  remove?(path: string, options?: { ignoreAbsent: boolean }): Promise<void>;
  stat?(path: string): Promise<{ size: number; lastModified: number }>;
  exists(path: string): Promise<boolean>;
  readJSON(path: string): Promise<unknown>;
  writeJSON(path: string, value: unknown, options: { tmpPath: string }): Promise<void>;
};
declare const PathUtils: { profileDir: string; join(...paths: string[]): string };
interface PaperItem {
  id: number;
  key: string;
  libraryID: number;
  parentID?: number;
  parentItem?: PaperItem;
  getAttachments?(): number[];
  fileExists?(): Promise<boolean>;
  getFilePathAsync?(): Promise<string | false>;
  readonly attachmentText?: Promise<string | undefined | null>;
  readonly attachmentModificationTime?: Promise<number | undefined>;
  getTags?(): { tag: string; type?: number }[];
  addTag?(name: string, type?: number): boolean;
  removeTag?(name: string): boolean;
  getAnnotations?(): Array<{ annotationText: string; annotationPosition: string }>;
  isAttachment?(): boolean;
  isPDFAttachment?(): boolean;
  attachmentFilename?: string;
  attachmentContentType?: string;
  library: { libraryType: string };
  deleted: boolean;
  isRegularItem(): boolean;
  isEditable(): boolean;
  getField(name: string): string;
  setField(name: string, value: string): void;
  saveTx(): Promise<unknown>;
}
interface ReaderHost {
  itemID: number;
  tabID?: string;
  _window: Window;
  _iframe?: HTMLElement;
  _type?: string;
  _initPromise?: Promise<unknown>;
  _isUninitialized?: boolean;
  _isTabClosed?: boolean;
  _bottomPlaceholderHeight?: number;
  _isReadOnly?(): boolean;
  _internalReader: any;
  _iframeWindow: Window;
  navigate(to: { pageIndex: number; position?: { pageIndex: number; rects: number[][] } }): Promise<void>;
}
