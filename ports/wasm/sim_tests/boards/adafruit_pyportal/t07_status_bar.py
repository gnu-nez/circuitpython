# supervisor.status_bar starts with the console and the display both on, as on a board, and
# what a program sets stays set.  Review finding R10: both read False from the start (the
# port's status bar never set the object up), and the port's status bar ignored them.
import supervisor

bar = supervisor.status_bar
print("console", bar.console, "display", bar.display)
bar.console = False
bar.display = False
print("console", bar.console, "display", bar.display)
bar.console = True
bar.display = True
print("console", bar.console, "display", bar.display)
