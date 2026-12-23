require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "rentgen-react-native"
  s.version      = package["version"]
  s.summary      = "Native metrics for the RentGen debugger"
  s.homepage     = package["homepage"]
  s.license      = { :type => "RentGen SDK License", :file => "LICENSE" }
  s.authors      = package["author"]["name"]
  s.platforms    = { :ios => "13.0" }
  s.source       = { :git => "https://github.com/gennadysx/rentgen-react-native.git", :tag => "v#{s.version}" }
  s.source_files = "ios/**/*.{h,m,mm}"
  s.frameworks   = "UserNotifications", "Network", "QuartzCore"
  s.weak_frameworks = "OSLog"
  s.libraries = "sqlite3"

  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"
  end
end
