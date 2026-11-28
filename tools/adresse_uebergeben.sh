#!/bin/zsh
# Nimmt die Adresse der Audible-Fehlerseite entgegen und reicht sie an audible_export.py weiter.
echo ""
echo "Bitte die Adresse der Seite 'Seite wurde nicht gefunden' hier einfügen (Cmd+V) und Enter drücken:"
read -r adresse
if [[ "$adresse" == https://www.amazon.de/ap/maplanding*authorization_code* ]]; then
  print -rn -- "$adresse" > ~/.audible/bibliothek-redirect.txt
  echo "✓ Übergeben – der Export startet jetzt. Dieses Fenster kann geschlossen werden."
else
  echo "✗ Das ist nicht die richtige Adresse (sie muss mit https://www.amazon.de/ap/maplanding beginnen)."
  echo "  Bitte in Chrome noch einmal kopieren und dieses Skript erneut starten."
fi
