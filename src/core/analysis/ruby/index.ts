import type { Language } from '../language';

export const ruby: Language = {
  id: 'ruby',
  title: 'Ruby',
  endings: ['rb', 'rake', 'ru', 'gemspec'],
  names: ['Rakefile', 'Gemfile', 'Guardfile', 'Capfile', 'Vagrantfile', 'Podfile', 'Fastfile'],
  // Bundler's packages, types that Sorbet wrote, and what Rails writes from the database.
  made: { path: /(^|\/)(vendor\/(bundle|cache)|\.bundle|sorbet\/rbi)\/|(^|\/)db\/\w*schema\.rb$/ },
  tests: /_(spec|test)\.rb$|(^|\/)test_[^/]+\.rb$/,
  setup: /(^|\/)(Gemfile|Guardfile|Capfile|Vagrantfile|Podfile|config\.ru|[^/]+\.gemspec)$/,
  joiner: '#',
  comments: { line: '#', block: ['=begin', '=end'] },
};
