// XPCOM and privileged globals injected by Zotero's bootstrap sandbox.
declare const Zotero: any;
declare const Services: any;
declare const Components: any;
declare const IOUtils: {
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
  _bottomPlaceholderHeight?: number;
  _isReadOnly?(): boolean;
  _internalReader: any;
  _iframeWindow: Window;
  navigate(to: { pageIndex: number }): Promise<void>;
}
