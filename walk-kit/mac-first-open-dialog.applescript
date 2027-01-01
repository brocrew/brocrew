on run argv
  set mode to item 1 of argv
  set captured to ""
  tell application "System Events"
    repeat with appName in {"CoreServicesUIAgent", "DiskImageMounter", "SecurityAgent"}
      if exists process appName then
        tell process appName
          repeat with promptWindow in windows
            set words to ""
            try
              repeat with element in (every static text of promptWindow)
                set words to words & (value of element as text) & linefeed
              end repeat
            end try
            if words is not "" then
              set captured to captured & (appName as text) & linefeed & words
              if mode is "open-known-download" and words contains "BroCrew" and ¬
                (words contains "downloaded from the Internet" or words contains "downloaded from the internet") and ¬
                (exists button "Open" of promptWindow) then
                click button "Open" of promptWindow
              end if
            end if
          end repeat
        end tell
      end if
    end repeat
  end tell
  if captured is "" then return "No matching system dialog was readable at the time of capture."
  return captured
end run
