# The CYW43439's Wi-Fi: the radio is there (the network bridge stands in for the air).
import wifi
print(type(wifi.radio).__name__, len(wifi.radio.mac_address), "byte MAC")
