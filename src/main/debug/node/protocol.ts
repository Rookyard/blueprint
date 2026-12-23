/** The part of V8's inspector protocol that's used here, from https://chromedevtools.github.io/devtools-protocol/v8 */
export namespace Protocol {
  export interface RemoteObject {
    type: 'object' | 'function' | 'undefined' | 'string' | 'number' | 'boolean' | 'symbol' | 'bigint';
    subtype?: string;
    className?: string;
    value?: unknown;
    unserializableValue?: string;
    description?: string;
    objectId?: string;
    preview?: ObjectPreview;
  }
  export interface ObjectPreview {
    type: string;
    subtype?: string;
    description?: string;
    overflow: boolean;
    properties: PropertyPreview[];
    entries?: Array<{ key?: ObjectPreview; value: ObjectPreview }>;
  }
  export interface PropertyPreview {
    name: string;
    type: string;
    value?: string;
    valuePreview?: ObjectPreview;
    subtype?: string;
  }
  export interface PropertyDescriptor {
    name: string;
    value?: RemoteObject;
    writable?: boolean;
    get?: RemoteObject;
    set?: RemoteObject;
    configurable: boolean;
    enumerable: boolean;
    isOwn?: boolean;
    symbol?: RemoteObject;
  }
  export interface CallArgument {
    value?: unknown;
    unserializableValue?: string;
    objectId?: string;
  }
  export interface ExceptionDetails {
    text: string;
    exception?: RemoteObject;
  }
  export interface Location {
    scriptId: string;
    /** From 0. */
    lineNumber: number;
    columnNumber?: number;
  }
  export interface CallFrame {
    callFrameId: string;
    functionName: string;
    functionLocation?: Location;
    location: Location;
    url: string;
    scopeChain: Scope[];
    this: RemoteObject;
    returnValue?: RemoteObject;
  }
  export interface Scope {
    type: 'global' | 'local' | 'with' | 'closure' | 'catch' | 'block' | 'script' | 'eval' | 'module';
    object: RemoteObject;
    name?: string;
  }
  export interface StackTrace {
    description?: string;
    callFrames: Array<{
      functionName: string;
      scriptId: string;
      url: string;
      lineNumber: number;
      columnNumber: number;
    }>;
    parent?: StackTrace;
  }
  export interface Evaluated {
    result: RemoteObject;
    exceptionDetails?: ExceptionDetails;
  }
  interface None {
    params: undefined;
    result: Record<string, never>;
  }
  interface Does<P> {
    params: P;
    result: Record<string, never>;
  }

  export interface Methods {
    'Runtime.enable': None;
    'Runtime.getIsolateId': None;
    'Runtime.runIfWaitingForDebugger': None;
    'Runtime.addBinding': Does<{ name: string }>;
    'Runtime.evaluate': {
      params: {
        expression: string;
        objectGroup?: string;
        generatePreview?: boolean;
        throwOnSideEffect?: boolean;
        replMode?: boolean;
        silent?: boolean;
        awaitPromise?: boolean;
        includeCommandLineAPI?: boolean;
        timeout?: number;
        contextId?: number;
      };
      result: Evaluated;
    };
    'Runtime.callFunctionOn': {
      params: {
        functionDeclaration: string;
        objectId: string;
        arguments?: CallArgument[];
        objectGroup?: string;
        generatePreview?: boolean;
        throwOnSideEffect?: boolean;
        silent?: boolean;
      };
      result: Evaluated;
    };
    'Runtime.getProperties': {
      params: {
        objectId: string;
        ownProperties?: boolean;
        accessorPropertiesOnly?: boolean;
        generatePreview?: boolean;
        nonIndexedPropertiesOnly?: boolean;
      };
      result: {
        result: PropertyDescriptor[];
        internalProperties?: Array<{ name: string; value?: RemoteObject }>;
        privateProperties?: Array<{
          name: string;
          value?: RemoteObject;
          get?: RemoteObject;
          set?: RemoteObject;
        }>;
        exceptionDetails?: ExceptionDetails;
      };
    };
    'Runtime.compileScript': {
      params: { expression: string; sourceURL: string; persistScript: boolean };
      result: { scriptId?: string; exceptionDetails?: ExceptionDetails };
    };
    'Runtime.releaseObjectGroup': Does<{ objectGroup: string }>;
    'Debugger.enable': None;
    'Debugger.pause': None;
    'Debugger.resume': Does<{ terminateOnResume?: boolean }>;
    'Debugger.stepOver': None;
    'Debugger.stepInto': Does<{ breakOnAsyncCall?: boolean }>;
    'Debugger.stepOut': None;
    'Debugger.setAsyncCallStackDepth': Does<{ maxDepth: number }>;
    'Debugger.setBlackboxPatterns': Does<{ patterns: string[] }>;
    'Debugger.getScriptSource': { params: { scriptId: string }; result: { scriptSource: string } };
    'Debugger.setPauseOnExceptions': Does<{ state: 'none' | 'uncaught' | 'all' }>;
    'Debugger.setInstrumentationBreakpoint': {
      params: { instrumentation: 'beforeScriptExecution' | 'beforeScriptWithSourceMapExecution' };
      result: { breakpointId: string };
    };
    'Debugger.setBreakpointByUrl': {
      params: { lineNumber: number; urlRegex: string; columnNumber?: number; condition?: string };
      result: { breakpointId: string; locations: Location[] };
    };
    'Debugger.setBreakpoint': {
      params: { location: Location; condition?: string };
      result: { breakpointId: string; actualLocation: Location };
    };
    'Debugger.removeBreakpoint': Does<{ breakpointId: string }>;
    'Debugger.getPossibleBreakpoints': {
      params: { start: Location; end?: Location; restrictToFunction?: boolean };
      result: { locations: Array<Location & { type?: 'debuggerStatement' | 'call' | 'return' }> };
    };
    'Debugger.evaluateOnCallFrame': {
      params: {
        callFrameId: string;
        expression: string;
        objectGroup?: string;
        generatePreview?: boolean;
        throwOnSideEffect?: boolean;
        silent?: boolean;
        includeCommandLineAPI?: boolean;
        timeout?: number;
      };
      result: Evaluated;
    };
    'Debugger.setVariableValue': Does<{
      scopeNumber: number;
      variableName: string;
      newValue: CallArgument;
      callFrameId: string;
    }>;
    'NodeWorker.enable': Does<{ waitForDebuggerOnStart: boolean }>;
    'NodeWorker.sendMessageToWorker': Does<{ message: string; sessionId: string }>;
    'NodeRuntime.notifyWhenWaitingForDisconnect': Does<{ enabled: boolean }>;
  }
  export interface Paused {
    callFrames: CallFrame[];
    reason: string;
    data?: Record<string, unknown>;
    hitBreakpoints?: string[];
    asyncStackTrace?: StackTrace;
  }
  export interface ScriptParsed {
    scriptId: string;
    url: string;
    endLine: number;
    endColumn: number;
    sourceMapURL?: string;
    isModule?: boolean;
    length?: number;
    executionContextId: number;
  }
  export interface Events {
    'Runtime.executionContextDestroyed': { executionContextId: number };
    'Runtime.bindingCalled': { name: string; payload: string };
    'Runtime.consoleAPICalled': {
      type: string;
      args: RemoteObject[];
      stackTrace?: StackTrace;
    };
    'Debugger.scriptParsed': ScriptParsed;
    'Debugger.breakpointResolved': { breakpointId: string; location: Location };
    'Debugger.paused': Paused;
    'Debugger.resumed': undefined;
    'NodeWorker.attachedToWorker': {
      sessionId: string;
      workerInfo: { workerId: string; type: string; title: string; url: string };
      waitingForDebugger: boolean;
    };
    'NodeWorker.detachedFromWorker': { sessionId: string };
    'NodeWorker.receivedMessageFromWorker': { sessionId: string; message: string };
    'NodeRuntime.waitingForDisconnect': undefined;
  }
}
