/**
 * The product's name lives here and nowhere else.
 * To rename the app, change this file and `productName` in package.json.
 */
export const PRODUCT = {
  name: 'Blueprint',
  slug: 'blueprint',
  appId: 'org.rookyard.blueprint',
  maker: 'Rookyard',
  repository: 'https://github.com/Rookyard/blueprint',
  /** Folder Blueprint makes inside a project, only when the person turns that on. */
  projectFolder: '.blueprint',
} as const;
