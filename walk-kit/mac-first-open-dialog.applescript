on readAndAct(processName, promptContainer, actionMode)
  set promptText to ""
  tell application "System Events"
    repeat with promptLabel in (every static text of promptContainer)
      try
        set promptText to promptText & (value of promptLabel as text) & linefeed
      end try
    end repeat
    if promptText is "" then return ""
    set promptReceipt to processName & linefeed & promptText
    if actionMode is "replace-older-brocrew" and promptText contains "BroCrew" and ¬
      promptText contains "An older item named" and promptText contains "replace it with the newer one" and ¬
      (exists button "Replace" of promptContainer) then
      click button "Replace" of promptContainer
      return promptReceipt & "Button selected: Replace" & linefeed
    end if
    if actionMode is "open-known-download" and promptText contains "BroCrew" and ¬
      promptText contains "downloaded from the Internet" and promptText contains "sure you want to open it" and ¬
      (exists button "Open" of promptContainer) then
      click button "Open" of promptContainer
      return promptReceipt & "Button selected: Open" & linefeed
    end if
    if actionMode is "allow-local-safari-download" and promptText contains "allow downloads" and ¬
      promptText contains "127.0.0.1" and (exists button "Allow" of promptContainer) then
      click button "Allow" of promptContainer
      return promptReceipt & "Button selected: Allow" & linefeed
    end if
  end tell
  return promptReceipt
end readAndAct

on run argv
  set actionMode to item 1 of argv
  set promptReceipt to ""
  set processNames to {"CoreServicesUIAgent", "DiskImageMounter", "SecurityAgent"}
  if actionMode is "allow-local-safari-download" then set processNames to {"Safari"}
  if actionMode is "replace-older-brocrew" then set processNames to {"Finder"}
  tell application "System Events"
    repeat with candidateName in processNames
      set processName to candidateName as text
      if exists process processName then
        set candidateWindows to windows of process processName
        repeat with candidateWindow in candidateWindows
          try
            set resultText to my readAndAct(processName, contents of candidateWindow, actionMode)
            set promptReceipt to promptReceipt & resultText
            if resultText contains "Button selected:" then return promptReceipt
          end try
          try
            set candidateSheets to sheets of candidateWindow
            repeat with candidateSheet in candidateSheets
              set resultText to my readAndAct(processName, contents of candidateSheet, actionMode)
              set promptReceipt to promptReceipt & resultText
              if resultText contains "Button selected:" then return promptReceipt
            end repeat
          end try
        end repeat
      end if
    end repeat
  end tell
  if promptReceipt is "" then return "No matching system dialog was readable at the time of capture."
  return promptReceipt
end run
